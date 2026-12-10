import type pg from "pg";
import type { PageQuery } from "../../lib/params.js";
import { transaction } from "../../lib/tx.js";
import { messages, slaDue, type Category, type Classification, type Priority, type Status } from "./domain.js";

export interface TicketSummary {
  id: number;
  flat: string | null;
  status: Status;
  category: Category | null;
  priority: Priority | null;
  summary: string | null;
  vendor: { id: number; name: string } | null;
  createdAt: string;
  slaDueAt: string | null;
  resolvedAt: string | null;
  /** Past its SLA: still open after the deadline, or resolved after it. */
  breached: boolean;
}

export interface Ticket extends TicketSummary {
  source: "whatsapp" | "staff";
  phone: string | null;
  text: string;
  classifier: "claude" | "rules" | null;
  attempts: number;
  error: string | null;
  events: { kind: string; detail: string; actor: string; at: string }[];
  messages: { to: string; body: string; status: string; at: string }[];
}

export interface Claimed {
  id: number;
  attempts: number;
  text: string;
}

export interface TicketFilter {
  status?: Status | undefined;
  category?: Category | undefined;
  breached?: boolean | undefined;
  open?: boolean | undefined;
}

export type UpdateResult = "ok" | "not_found" | "unclassified" | "bad_vendor";

interface SummaryRow {
  id: string;
  flat: string | null;
  status: Status;
  category: Category | null;
  priority: Priority | null;
  summary: string | null;
  vendor_id: string | null;
  vendor_name: string | null;
  created_at: Date;
  sla_due_at: Date | null;
  resolved_at: Date | null;
  breached: boolean;
}

const SUMMARY = `t.id, t.flat, t.status, t.category, t.priority, t.summary, t.vendor_id, v.name AS vendor_name, t.created_at, t.sla_due_at,
  t.resolved_at, coalesce(coalesce(t.resolved_at, now()) > t.sla_due_at, false) AS breached`;

const toSummary = (r: SummaryRow): TicketSummary => ({
  id: Number(r.id),
  flat: r.flat,
  status: r.status,
  category: r.category,
  priority: r.priority,
  summary: r.summary,
  vendor: r.vendor_id ? { id: Number(r.vendor_id), name: r.vendor_name ?? "" } : null,
  createdAt: r.created_at.toISOString(),
  slaDueAt: r.sla_due_at?.toISOString() ?? null,
  resolvedAt: r.resolved_at?.toISOString() ?? null,
  breached: r.breached,
});

type Db = pg.Pool | pg.PoolClient;
const event = (db: Db, ticketId: number | string, kind: string, detail: string, actor: string) =>
  db.query("INSERT INTO ticket_events (ticket_id, kind, detail, actor) VALUES ($1, $2, $3, $4)", [ticketId, kind, detail, actor]);
const send = (db: Db, owner: number, ticketId: number | string | null, to: string | null, body: string) =>
  to ? db.query("INSERT INTO outbox (api_key_id, ticket_id, to_phone, body) VALUES ($1, $2, $3, $4)", [owner, ticketId, to, body]) : null;

export class TicketRepository {
  constructor(private readonly pool: pg.Pool) {}

  /**
   * Opens a ticket from a WhatsApp message or a staff entry; the flat comes from the resident directory when not given.
   * A repeated external id (a redelivered webhook) returns the first ticket.
   */
  async open(
    owner: number,
    t: { externalId: string; source: "whatsapp" | "staff"; phone: string | null; flat: string | null; text: string; actor: string },
  ): Promise<{ id: number; duplicate: boolean }> {
    return transaction(this.pool, async (db) => {
      const { rows } = await db.query<{ id: string }>(
        `INSERT INTO tickets (api_key_id, external_id, source, phone, flat, text)
         VALUES ($1, $2, $3, $4, coalesce($5, (SELECT flat FROM residents WHERE api_key_id = $1 AND phone = $4)), $6)
         ON CONFLICT (api_key_id, external_id) DO NOTHING RETURNING id`,
        [owner, t.externalId, t.source, t.phone, t.flat, t.text],
      );
      if (!rows[0]) {
        const existing = await db.query<{ id: string }>("SELECT id FROM tickets WHERE api_key_id = $1 AND external_id = $2", [
          owner,
          t.externalId,
        ]);
        return { id: Number(existing.rows[0]!.id), duplicate: true };
      }
      await event(
        db,
        rows[0].id,
        "received",
        t.source === "whatsapp" ? "Complaint received on WhatsApp" : "Complaint logged by staff",
        t.actor,
      );
      return { id: Number(rows[0].id), duplicate: false };
    });
  }

  /** Leases unclassified tickets, plus any whose lease expired (a worker died); SKIP LOCKED keeps workers apart. */
  async claim(limit: number, leaseMs: number): Promise<Claimed[]> {
    const { rows } = await this.pool.query<{ id: string; attempts: number; text: string }>(
      `WITH due AS (
         SELECT id FROM tickets
         WHERE classified_at IS NULL AND run_after <= now() AND (locked_until IS NULL OR locked_until < now())
         ORDER BY id LIMIT $1 FOR UPDATE SKIP LOCKED
       )
       UPDATE tickets t SET attempts = t.attempts + 1, locked_until = now() + make_interval(secs => $2::float8 / 1000)
       FROM due WHERE t.id = due.id
       RETURNING t.id, t.attempts, t.text`,
      [limit, leaseMs],
    );
    return rows.map((r) => ({ id: Number(r.id), attempts: r.attempts, text: r.text }));
  }

  async retry(id: number, delayMs: number, error: string): Promise<void> {
    await this.pool.query(
      `UPDATE tickets SET locked_until = NULL, error = $3, run_after = now() + make_interval(secs => $2::float8 / 1000)
       WHERE id = $1 AND classified_at IS NULL`,
      [id, delayMs, error],
    );
  }

  /**
   * Records the classification, sets the SLA, assigns the active vendor for the category with the fewest open jobs,
   * and queues the WhatsApp replies, all in one transaction. A ticket already classified (a lease that expired while
   * the first worker was still running) is left alone.
   */
  async classified(id: number, c: Classification, by: "claude" | "rules", note: string | null): Promise<void> {
    await transaction(this.pool, async (db) => {
      const { rows } = await db.query<{ api_key_id: string; phone: string | null; flat: string | null; created_at: Date }>(
        "SELECT api_key_id, phone, flat, created_at FROM tickets WHERE id = $1 AND classified_at IS NULL FOR UPDATE",
        [id],
      );
      const t = rows[0];
      if (!t) return;
      const owner = Number(t.api_key_id);
      const due = slaDue(t.created_at, c.priority);
      const vendor = (
        await db.query<{ id: string; name: string; phone: string }>(
          `SELECT v.id, v.name, v.phone FROM vendors v
           WHERE v.api_key_id = $1 AND v.active AND $2 = ANY (v.categories)
           ORDER BY (SELECT count(*) FROM tickets o WHERE o.vendor_id = v.id AND o.status <> 'resolved'), v.id LIMIT 1`,
          [owner, c.category],
        )
      ).rows[0];
      await db.query(
        `UPDATE tickets SET category = $2, priority = $3, summary = $4, classifier = $5, classified_at = now(), sla_due_at = $6,
           locked_until = NULL, error = $7, vendor_id = $8, status = CASE WHEN $8::bigint IS NULL THEN 'new' ELSE 'assigned' END,
           assigned_at = CASE WHEN $8::bigint IS NULL THEN NULL ELSE now() END
         WHERE id = $1`,
        [id, c.category, c.priority, c.summary, by, due, note, vendor?.id ?? null],
      );
      await event(
        db,
        id,
        "classified",
        `${c.category}, ${c.priority} priority (${by === "claude" ? "Claude" : "keyword rules"})`,
        "system",
      );
      if (vendor) {
        await event(db, id, "assigned", `Assigned to ${vendor.name}`, "system");
        await send(db, owner, id, vendor.phone, messages.job(id, t.flat, c, due));
      } else {
        await event(db, id, "unassigned", `No active vendor for ${c.category}: the office must assign one`, "system");
      }
      await send(db, owner, id, t.phone, messages.received(id, c, due, vendor?.name ?? null));
    });
  }

  async list(owner: number, f: TicketFilter, page: PageQuery): Promise<TicketSummary[]> {
    const { rows } = await this.pool.query<SummaryRow>(
      `SELECT ${SUMMARY} FROM tickets t LEFT JOIN vendors v ON v.id = t.vendor_id
       WHERE t.api_key_id = $1 AND ($2::text IS NULL OR t.status = $2) AND ($3::text IS NULL OR t.category = $3)
         AND ($4::boolean IS NULL OR coalesce(t.status <> 'resolved' AND t.sla_due_at < now(), false) = $4)
         AND ($5::boolean IS NULL OR (t.status <> 'resolved') = $5)
       ORDER BY t.id DESC LIMIT $6 OFFSET $7`,
      [owner, f.status ?? null, f.category ?? null, f.breached ?? null, f.open ?? null, page.limit, page.offset],
    );
    return rows.map(toSummary);
  }

  async get(owner: number, id: number): Promise<Ticket | undefined> {
    const { rows } = await this.pool.query<
      SummaryRow & {
        source: "whatsapp" | "staff";
        phone: string | null;
        text: string;
        classifier: "claude" | "rules" | null;
        attempts: number;
        error: string | null;
      }
    >(
      `SELECT ${SUMMARY}, t.source, t.phone, t.text, t.classifier, t.attempts, t.error
       FROM tickets t LEFT JOIN vendors v ON v.id = t.vendor_id WHERE t.api_key_id = $1 AND t.id = $2`,
      [owner, id],
    );
    const r = rows[0];
    if (!r) return undefined;
    const [events, outbox] = await Promise.all([
      this.pool.query<{ kind: string; detail: string; actor: string; at: Date }>(
        "SELECT kind, detail, actor, at FROM ticket_events WHERE ticket_id = $1 ORDER BY id",
        [id],
      ),
      this.pool.query<{ to_phone: string; body: string; status: string; created_at: Date }>(
        "SELECT to_phone, body, status, created_at FROM outbox WHERE ticket_id = $1 ORDER BY id",
        [id],
      ),
    ]);
    return {
      ...toSummary(r),
      source: r.source,
      phone: r.phone,
      text: r.text,
      classifier: r.classifier,
      attempts: r.attempts,
      error: r.error,
      events: events.rows.map((e) => ({ kind: e.kind, detail: e.detail, actor: e.actor, at: e.at.toISOString() })),
      messages: outbox.rows.map((m) => ({ to: m.to_phone, body: m.body, status: m.status, at: m.created_at.toISOString() })),
    };
  }

  /**
   * A staff change under a row lock: reassign, reprioritise (which moves the SLA), recategorise or change status.
   * Each change is logged, and the resident or the new vendor is told on WhatsApp.
   */
  async update(
    owner: number,
    id: number,
    u: {
      status?: Status | undefined;
      vendorId?: number | undefined;
      priority?: Priority | undefined;
      category?: Category | undefined;
      by: string;
    },
  ): Promise<UpdateResult> {
    return transaction(this.pool, async (db) => {
      const { rows } = await db.query<{
        phone: string | null;
        flat: string | null;
        status: Status;
        category: Category | null;
        priority: Priority | null;
        summary: string | null;
        vendor_id: string | null;
        created_at: Date;
        classified_at: Date | null;
      }>(
        "SELECT phone, flat, status, category, priority, summary, vendor_id, created_at, classified_at FROM tickets WHERE api_key_id = $1 AND id = $2 FOR UPDATE",
        [owner, id],
      );
      const t = rows[0];
      if (!t) return "not_found";
      if (!t.classified_at || !t.category || !t.priority) return "unclassified";
      let vendor: { id: string; name: string; phone: string } | undefined;
      if (u.vendorId !== undefined && String(u.vendorId) !== t.vendor_id) {
        vendor = (
          await db.query<{ id: string; name: string; phone: string }>(
            "SELECT id, name, phone FROM vendors WHERE api_key_id = $1 AND id = $2 AND active",
            [owner, u.vendorId],
          )
        ).rows[0];
        if (!vendor) return "bad_vendor";
      }
      const category = u.category ?? t.category;
      const priority = u.priority ?? t.priority;
      const due = slaDue(t.created_at, priority);
      let status = u.status ?? t.status;
      if (vendor && status === "new") status = "assigned";
      await db.query(
        `UPDATE tickets SET status = $3, category = $4, priority = $5, sla_due_at = $6, vendor_id = coalesce($7, vendor_id),
           assigned_at = CASE WHEN $7::bigint IS NULL THEN assigned_at ELSE now() END,
           resolved_at = CASE WHEN $3 = 'resolved' THEN coalesce(resolved_at, now()) ELSE NULL END
         WHERE id = $1 AND api_key_id = $2`,
        [id, owner, status, category, priority, due, vendor?.id ?? null],
      );
      if (category !== t.category) await event(db, id, "category", `Category changed to ${category}`, u.by);
      if (priority !== t.priority) await event(db, id, "priority", `Priority changed to ${priority}: due ${due.toISOString()}`, u.by);
      if (vendor) {
        await event(db, id, "assigned", `Assigned to ${vendor.name}`, u.by);
        await send(db, owner, id, vendor.phone, messages.job(id, t.flat, { category, priority, summary: t.summary ?? "" }, due));
      }
      if (status !== t.status) {
        await event(db, id, "status", `Status changed to ${status}`, u.by);
        if (status === "resolved") await send(db, owner, id, t.phone, messages.resolved(id));
      }
      return "ok";
    });
  }

  /**
   * A vendor's START or DONE reply on WhatsApp. Runs once per message id; only the vendor's own open job changes.
   * Returns what happened, for the reply and the metrics.
   */
  async vendorCommand(
    owner: number,
    messageId: string,
    vendorPhone: string,
    cmd: { action: "start" | "done"; ticketId: number },
  ): Promise<"done" | "started" | "duplicate" | "not_your_job"> {
    return transaction(this.pool, async (db) => {
      const fresh = await db.query("INSERT INTO webhook_messages (api_key_id, message_id) VALUES ($1, $2) ON CONFLICT DO NOTHING", [
        owner,
        messageId,
      ]);
      if (fresh.rowCount === 0) return "duplicate";
      const { rows } = await db.query<{ phone: string | null; vendor_name: string }>(
        `SELECT t.phone, v.name AS vendor_name FROM tickets t JOIN vendors v ON v.id = t.vendor_id
         WHERE t.api_key_id = $1 AND t.id = $2 AND v.phone = $3 AND t.status <> 'resolved' FOR UPDATE OF t`,
        [owner, cmd.ticketId, vendorPhone],
      );
      const t = rows[0];
      if (!t) {
        await send(db, owner, null, vendorPhone, messages.unknownTicket(cmd.ticketId));
        return "not_your_job";
      }
      if (cmd.action === "start") {
        await db.query("UPDATE tickets SET status = 'in_progress' WHERE id = $1", [cmd.ticketId]);
        await event(db, cmd.ticketId, "status", "Vendor started work", t.vendor_name);
        await send(db, owner, cmd.ticketId, t.phone, messages.started(cmd.ticketId, t.vendor_name));
        return "started";
      }
      await db.query("UPDATE tickets SET status = 'resolved', resolved_at = now() WHERE id = $1", [cmd.ticketId]);
      await event(db, cmd.ticketId, "status", "Vendor marked it fixed", t.vendor_name);
      await send(db, owner, cmd.ticketId, t.phone, messages.resolved(cmd.ticketId));
      return "done";
    });
  }

  /** Is this phone an active vendor of the society? Vendor messages are commands, not complaints. */
  async isVendor(owner: number, phone: string): Promise<boolean> {
    const { rowCount } = await this.pool.query("SELECT 1 FROM vendors WHERE api_key_id = $1 AND phone = $2 AND active", [owner, phone]);
    return rowCount === 1;
  }

  /** The SLA dashboard: open work by status and category, breaches, what is due soon, and each vendor's record. */
  async dashboard(owner: number) {
    const [totals, categories, vendors, overdue] = await Promise.all([
      this.pool.query<{
        new: number;
        assigned: number;
        in_progress: number;
        resolved_30d: number;
        breached_open: number;
        due_soon: number;
        unclassified: number;
        met_30d: number;
      }>(
        `SELECT count(*) FILTER (WHERE status = 'new' AND classified_at IS NOT NULL)::int AS new,
           count(*) FILTER (WHERE status = 'assigned')::int AS assigned,
           count(*) FILTER (WHERE status = 'in_progress')::int AS in_progress,
           count(*) FILTER (WHERE status = 'resolved' AND resolved_at > now() - interval '30 days')::int AS resolved_30d,
           count(*) FILTER (WHERE status = 'resolved' AND resolved_at > now() - interval '30 days' AND resolved_at <= sla_due_at)::int AS met_30d,
           count(*) FILTER (WHERE status <> 'resolved' AND sla_due_at < now())::int AS breached_open,
           count(*) FILTER (WHERE status <> 'resolved' AND sla_due_at BETWEEN now() AND now() + interval '2 hours')::int AS due_soon,
           count(*) FILTER (WHERE classified_at IS NULL)::int AS unclassified
         FROM tickets WHERE api_key_id = $1 AND (status <> 'resolved' OR resolved_at > now() - interval '30 days')`,
        [owner],
      ),
      this.pool.query<{ category: Category; open: number; breached: number }>(
        `SELECT category, count(*)::int AS open, count(*) FILTER (WHERE sla_due_at < now())::int AS breached
         FROM tickets WHERE api_key_id = $1 AND status <> 'resolved' AND category IS NOT NULL GROUP BY category ORDER BY open DESC`,
        [owner],
      ),
      this.pool.query<{ id: string; name: string; open: number; resolved: number; met: number; median_hours: number | null }>(
        `SELECT v.id, v.name,
           count(t.id) FILTER (WHERE t.status <> 'resolved')::int AS open,
           count(t.id) FILTER (WHERE t.status = 'resolved')::int AS resolved,
           count(t.id) FILTER (WHERE t.status = 'resolved' AND t.resolved_at <= t.sla_due_at)::int AS met,
           (percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM t.resolved_at - t.created_at) / 3600)
              FILTER (WHERE t.status = 'resolved'))::float8 AS median_hours
         FROM vendors v LEFT JOIN tickets t ON t.vendor_id = v.id AND (t.status <> 'resolved' OR t.resolved_at > now() - interval '30 days')
         WHERE v.api_key_id = $1 GROUP BY v.id ORDER BY open DESC, v.name`,
        [owner],
      ),
      this.pool.query<SummaryRow>(
        `SELECT ${SUMMARY} FROM tickets t LEFT JOIN vendors v ON v.id = t.vendor_id
         WHERE t.api_key_id = $1 AND t.status <> 'resolved' AND t.sla_due_at < now() + interval '2 hours'
         ORDER BY t.sla_due_at LIMIT 20`,
        [owner],
      ),
    ]);
    const s = totals.rows[0]!;
    return {
      open: { new: s.new, assigned: s.assigned, inProgress: s.in_progress, unclassified: s.unclassified },
      breachedOpen: s.breached_open,
      dueSoon: s.due_soon,
      resolved30d: s.resolved_30d,
      slaMet30d: s.resolved_30d ? s.met_30d / s.resolved_30d : null,
      categories: categories.rows,
      vendors: vendors.rows.map((v) => ({
        id: Number(v.id),
        name: v.name,
        open: v.open,
        resolved30d: v.resolved,
        slaMet30d: v.resolved ? v.met / v.resolved : null,
        medianHours: v.median_hours,
      })),
      attention: overdue.rows.map(toSummary),
    };
  }

  /** Global counts for the worker's gauges. */
  async backlog(): Promise<{ unclassified: number; breachedOpen: number }> {
    const { rows } = await this.pool.query<{ unclassified: number; breached_open: number }>(
      `SELECT count(*) FILTER (WHERE classified_at IS NULL)::int AS unclassified,
         count(*) FILTER (WHERE status <> 'resolved' AND sla_due_at < now())::int AS breached_open
       FROM tickets WHERE classified_at IS NULL OR status <> 'resolved'`,
    );
    return { unclassified: rows[0]!.unclassified, breachedOpen: rows[0]!.breached_open };
  }
}
