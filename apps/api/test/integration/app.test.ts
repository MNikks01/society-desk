import { createHmac } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp, type AppDeps } from "../../src/app.js";
import { createMetrics } from "../../src/lib/metrics.js";
import { migrate } from "../../src/lib/migrate.js";
import { ApiKeyRepository } from "../../src/modules/auth/repository.js";
import { LlmError, noLlm, type Llm } from "../../src/modules/llm/claude.js";
import { classifyByRules } from "../../src/modules/tickets/domain.js";
import { TicketRepository } from "../../src/modules/tickets/repository.js";
import { classifyTicket, type ClassifyDeps } from "../../src/modules/tickets/worker.js";
import { noWhatsApp } from "../../src/modules/whatsapp/client.js";
import { OutboxRepository } from "../../src/modules/whatsapp/outbox.js";
import { sendMessage } from "../../src/modules/whatsapp/sender.js";
import { inject } from "../inject.js";

const adminUrl = process.env.DATABASE_URL;
const dbName = `societydesk_test_${process.pid}_${Date.now()}`;
const silent = { error() {} };
const SECRET = "test-app-secret";
const NUMBER = "100200300";
const config: AppDeps["config"] = {
  LOG_LEVEL: "silent",
  RATE_LIMIT_PER_MINUTE: 1000,
  WEBHOOK_RATE_LIMIT_PER_MINUTE: 1000,
  TRUST_PROXY: false,
  CORS_ORIGINS: [],
  WHATSAPP_APP_SECRET: SECRET,
  WHATSAPP_VERIFY_TOKEN: "verify-me-please",
};

const RESIDENT = "919876543210";
const PLUMBER_A = "919800000001";
const PLUMBER_B = "919800000002";
const ELECTRICIAN = "919800000003";

describe.skipIf(!adminUrl)("society desk: WhatsApp intake, classification, assignment, SLAs (Postgres)", () => {
  let admin: pg.Pool;
  let pool: pg.Pool;
  let app: ReturnType<typeof buildApp>;
  let tickets: TicketRepository;
  let outbox: OutboxRepository;
  let key: string;
  let otherKey: string;
  const down = { soft: false, hard: false };
  const seen: string[] = [];
  // A stand-in for Claude: classifies with the keyword rules and records what it was asked.
  const llm: Llm = {
    enabled: true,
    classify(text) {
      seen.push(text);
      if (down.hard) return Promise.reject(new LlmError("model returned 400", false));
      if (down.soft) return Promise.reject(new LlmError("model rate limited", true));
      return Promise.resolve(classifyByRules(text));
    },
  };
  const auth = (k: string) => ({ authorization: `Bearer ${k}` });
  const post = (url: string, payload: object, k = key, headers: Record<string, string> = {}) =>
    inject(app, { method: "POST", url, headers: { ...auth(k), ...headers }, payload });
  const get = (url: string, k = key) => inject(app, { url, headers: auth(k) });
  const deps = (over: Partial<ClassifyDeps> = {}): ClassifyDeps => ({
    repo: tickets,
    llm,
    metrics: createMetrics(),
    log: silent,
    maxAttempts: 3,
    random: () => 0,
    ...over,
  });
  const drain = async (d = deps()) => {
    for (let i = 0; i < 50; i++) {
      await pool.query("UPDATE tickets SET run_after = now() WHERE classified_at IS NULL");
      const due = await tickets.claim(10, 60_000);
      if (!due.length) return;
      await Promise.all(due.map((t) => classifyTicket(t, d)));
    }
    throw new Error("queue did not drain");
  };
  let seq = 0;
  const webhook = (messages: object[], number = NUMBER, secret = SECRET) => {
    const body = JSON.stringify({
      object: "whatsapp_business_account",
      entry: [{ changes: [{ value: { metadata: { phone_number_id: number }, messages } }] }],
    });
    return inject(app, {
      method: "POST",
      url: "/webhooks/whatsapp",
      headers: {
        "content-type": "application/json",
        "x-hub-signature-256": `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`,
      },
      payload: body,
    });
  };
  const text = (from: string, body: string, id = `wamid.${++seq}`) => ({ id, from, type: "text", text: { body } });
  const latestTicket = async () => Number((await get("/v1/tickets?limit=1")).json().tickets[0].id);

  beforeAll(async () => {
    admin = new pg.Pool({ connectionString: adminUrl });
    await admin.query(`CREATE DATABASE ${dbName}`);
    const url = new URL(adminUrl!);
    url.pathname = `/${dbName}`;
    pool = new pg.Pool({ connectionString: url.toString() });
    for (const p of [admin, pool]) p.on("error", () => {});
    expect(await migrate(pool)).toEqual(["001_init.sql", "002_idempotency.sql"]);
    const keys = new ApiKeyRepository(pool);
    key = await keys.create("test");
    otherKey = await keys.create("other");
    tickets = new TicketRepository(pool);
    outbox = new OutboxRepository(pool);
    app = buildApp({ config, pool });
    const put = (payload: object, k = key) => inject(app, { method: "PUT", url: "/v1/society", headers: auth(k), payload });
    expect((await put({ name: "Green Meadows CHS", waPhoneNumberId: NUMBER })).statusCode).toBe(200);
    expect((await put({ name: "Copycat", waPhoneNumberId: NUMBER }, otherKey)).statusCode).toBe(409);
    expect((await post("/v1/residents", { phone: "+91 98765 43210", flat: "B-402", name: "Anita Rao" })).json()).toMatchObject({
      phone: RESIDENT,
      flat: "B-402",
    });
    for (const [name, phone, categories] of [
      ["Raju Plumbing", PLUMBER_A, ["plumbing", "water_supply"]],
      ["Sai Plumbing", PLUMBER_B, ["plumbing"]],
      ["Volt Electricals", ELECTRICIAN, ["electrical"]],
    ] as const)
      expect((await post("/v1/vendors", { name, phone, categories })).statusCode).toBe(201);
    expect((await post("/v1/vendors", { name: "Dup", phone: PLUMBER_A, categories: ["lift"] })).statusCode).toBe(409);
  });

  afterAll(async () => {
    await pool?.end();
    await admin?.query(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`);
    await admin?.end();
  });

  it("turns a WhatsApp complaint into an assigned ticket with an SLA, and closes it from the vendor's DONE reply", async () => {
    const complaint = text(RESIDENT, "Kitchen tap leaking badly since morning");
    expect((await webhook([complaint])).json()).toEqual({ handled: 1 });
    expect((await webhook([complaint])).statusCode).toBe(200); // Meta redelivers: still one ticket
    await drain(deps({ llm: noLlm }));
    const id = await latestTicket();
    let t = (await get(`/v1/tickets/${id}`)).json();
    expect(t).toMatchObject({
      source: "whatsapp",
      flat: "B-402",
      status: "assigned",
      category: "plumbing",
      priority: "high",
      classifier: "rules",
      vendor: { name: "Raju Plumbing" },
      breached: false,
    });
    expect(new Date(t.slaDueAt).getTime() - new Date(t.createdAt).getTime()).toBe(8 * 3_600_000);
    expect(t.messages.map((m: { to: string }) => m.to)).toEqual([PLUMBER_A, RESIDENT]);
    expect(t.messages[0].body).toContain(`Reply START ${id}`);
    expect((await pool.query("SELECT count(*)::int AS n FROM tickets")).rows[0].n).toBe(1);

    // The next plumbing job goes to the plumber with fewer open jobs.
    await webhook([text(RESIDENT, "Bathroom flush not working, toilet blocked")]);
    await drain(deps({ llm: noLlm }));
    expect((await get(`/v1/tickets/${await latestTicket()}`)).json().vendor.name).toBe("Sai Plumbing");

    // Vendor replies on WhatsApp: START, then DONE; a redelivered DONE changes nothing.
    await webhook([text(PLUMBER_A, `START ${id}`)]);
    expect((await get(`/v1/tickets/${id}`)).json().status).toBe("in_progress");
    const done = text(PLUMBER_A, `done #${id}`);
    await webhook([done]);
    await webhook([done]);
    t = (await get(`/v1/tickets/${id}`)).json();
    expect(t.status).toBe("resolved");
    expect(t.resolvedAt).not.toBeNull();
    expect(t.events.map((e: { kind: string }) => e.kind)).toEqual(["received", "classified", "assigned", "status", "status"]);
    expect(t.messages.filter((m: { to: string }) => m.to === RESIDENT).map((m: { body: string }) => m.body)).toEqual([
      expect.stringContaining(`#${id} registered`),
      expect.stringContaining("Raju Plumbing has started work"),
      expect.stringContaining("is marked fixed"),
    ]);
    expect((await pool.query("SELECT count(*)::int AS n FROM outbox WHERE body LIKE '%marked fixed%'")).rows[0].n).toBe(1);

    // Another vendor cannot close it, and gets told so; their message is not a complaint.
    await webhook([text(ELECTRICIAN, `DONE ${id}`)]);
    expect((await pool.query("SELECT body FROM outbox WHERE to_phone = $1", [ELECTRICIAN])).rows).toEqual([
      { body: `Job #${id} is not one of your open jobs.` },
    ]);
    expect((await get("/v1/tickets")).json().tickets).toHaveLength(2);
  });

  it("rejects unsigned webhooks, ignores unknown numbers, and asks for text once on a photo", async () => {
    const before = (await get("/v1/tickets")).json().tickets.length;
    expect((await webhook([text(RESIDENT, "lift stuck")], NUMBER, "wrong-secret")).statusCode).toBe(401);
    expect((await inject(app, { method: "POST", url: "/webhooks/whatsapp", payload: { object: "x", entry: [] } })).statusCode).toBe(401);
    expect((await webhook([text(RESIDENT, "lift stuck")], "999")).json()).toEqual({ handled: 0 });
    const photo = { id: "wamid.photo", from: RESIDENT, type: "image" };
    await webhook([photo]);
    await webhook([photo]);
    expect((await pool.query("SELECT count(*)::int AS n FROM outbox WHERE body LIKE 'Please type%'")).rows[0].n).toBe(1);
    expect((await get("/v1/tickets")).json().tickets.length).toBe(before);

    const handshake = (token: string) =>
      inject(app, { url: `/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=${token}&hub.challenge=abc123` });
    expect((await handshake("verify-me-please")).body).toBe("abc123");
    expect((await handshake("nope")).statusCode).toBe(403);
  });

  it("lets staff log, reassign, reprioritise and resolve tickets; with no vendor the office must assign", async () => {
    const body = { text: "Lift is stuck on 7th floor, someone inside", flat: "C-701", by: "Office" };
    const r1 = await post("/v1/tickets", body, key, { "idempotency-key": "staff-ticket-0001" });
    const r2 = await post("/v1/tickets", body, key, { "idempotency-key": "staff-ticket-0001" });
    expect(r1.statusCode).toBe(201);
    expect(r2.json().id).toBe(r1.json().id);
    const id = Number(r1.json().id);
    expect((await post(`/v1/tickets/${id}`, { status: "resolved", by: "Office" })).statusCode).toBe(409); // not classified yet
    await drain(deps({ llm: noLlm }));
    let t = (await get(`/v1/tickets/${id}`)).json();
    expect(t).toMatchObject({ category: "lift", priority: "urgent", status: "new", vendor: null });
    expect(t.events.at(-1)).toMatchObject({ kind: "unassigned" });

    const vendors = (await get("/v1/vendors")).json().vendors as { id: number; name: string }[];
    const volt = vendors.find((v) => v.name === "Volt Electricals")!.id;
    expect((await post(`/v1/tickets/${id}`, { vendorId: 99999, by: "Office" })).statusCode).toBe(422);
    expect((await post(`/v1/tickets/${id}`, { vendorId: volt, category: "electrical", priority: "normal", by: "Meena" })).statusCode).toBe(
      204,
    );
    t = (await get(`/v1/tickets/${id}`)).json();
    expect(t).toMatchObject({ status: "assigned", category: "electrical", priority: "normal", vendor: { id: volt } });
    expect(new Date(t.slaDueAt).getTime() - new Date(t.createdAt).getTime()).toBe(24 * 3_600_000);
    expect(t.events.slice(-3).map((e: { actor: string }) => e.actor)).toEqual(["Meena", "Meena", "Meena"]);
    expect((await post(`/v1/tickets/${id}`, { by: "Meena" })).statusCode).toBe(400);
    expect((await post(`/v1/tickets/${id}`, { status: "resolved", by: "Meena" })).statusCode).toBe(204);
    expect((await get(`/v1/tickets/${id}`)).json().status).toBe("resolved");
  });

  it("shows breaches and vendor SLA records on the dashboard", async () => {
    await webhook([text(RESIDENT, "No water in B-402 since night")]);
    await drain(deps({ llm: noLlm }));
    const id = await latestTicket();
    await pool.query("UPDATE tickets SET created_at = now() - interval '10 hours', sla_due_at = now() - interval '2 hours' WHERE id = $1", [
      id,
    ]);
    const d = (await get("/v1/dashboard")).json();
    expect(d.breachedOpen).toBe(1);
    expect(d.attention.map((t: { id: number }) => t.id)).toContain(id);
    expect(d.categories).toContainEqual({ category: "water_supply", open: 1, breached: 1 });
    expect(d.resolved30d).toBe(2);
    expect(d.vendors.find((v: { name: string }) => v.name === "Raju Plumbing")).toMatchObject({ open: 1, resolved30d: 1, slaMet30d: 1 });
    expect((await get("/v1/tickets?breached=true")).json().tickets.map((t: { id: number }) => t.id)).toEqual([id]);
    expect((await get("/v1/tickets?category=plumbing")).json().tickets).toHaveLength(2);
    expect((await get("/v1/tickets?category=plumbing&open=true")).json().tickets).toHaveLength(1);
    expect((await tickets.backlog()).breachedOpen).toBe(1);
  });

  it("scopes everything to the society's key", async () => {
    const id = await latestTicket();
    expect((await get(`/v1/tickets/${id}`, otherKey)).statusCode).toBe(404);
    expect((await post(`/v1/tickets/${id}`, { status: "resolved", by: "x" }, otherKey)).statusCode).toBe(404);
    expect((await get("/v1/tickets", otherKey)).json().tickets).toEqual([]);
    expect((await get("/v1/vendors", otherKey)).json().vendors).toEqual([]);
    expect((await get("/v1/dashboard", otherKey)).json().breachedOpen).toBe(0);
    expect((await get("/v1/tickets")).statusCode).toBe(200);
    expect((await inject(app, "/v1/tickets")).statusCode).toBe(401);
    expect((await get("/v1/tickets", "soc_nope")).statusCode).toBe(401);
  });

  it("uses Claude when it answers, retries it with backoff, and falls back to keyword rules", async () => {
    await post("/v1/tickets", { text: "Cockroaches all over the kitchen", by: "Office" });
    await drain();
    expect((await get(`/v1/tickets/${await latestTicket()}`)).json()).toMatchObject({ classifier: "claude", category: "pest_control" });
    expect(seen.at(-1)).toBe("Cockroaches all over the kitchen");

    down.soft = true;
    await post("/v1/tickets", { text: "Sparking from the meter box", by: "Office" });
    const id = await latestTicket();
    let [t] = await tickets.claim(10, 60_000);
    await classifyTicket(t!, deps());
    expect((await get(`/v1/tickets/${id}`)).json()).toMatchObject({ category: null, attempts: 1, error: "model rate limited" });
    await drain();
    down.soft = false;
    const r = (
      await pool.query<{ classifier: string; error: string; priority: string }>(
        "SELECT classifier, error, priority FROM tickets WHERE id = $1",
        [id],
      )
    ).rows[0]!;
    expect(r).toMatchObject({ classifier: "rules", priority: "urgent" });
    expect(r.error).toMatch(/keyword rules did/);

    down.hard = true;
    await post("/v1/tickets", { text: "Guard not at the gate", by: "Office" });
    [t] = await tickets.claim(10, 60_000);
    await classifyTicket(t!, deps());
    down.hard = false;
    expect((await get(`/v1/tickets/${await latestTicket()}`)).json()).toMatchObject({ classifier: "rules", category: "security" });
  });

  it("never lets two workers claim the same ticket or message, and sends what it can", async () => {
    for (let i = 0; i < 6; i++) await post("/v1/tickets", { text: `Garbage not collected ${i}`, by: "Office" });
    const [a, b] = await Promise.all([tickets.claim(4, 60_000), tickets.claim(4, 60_000)]);
    const ids = [...a, ...b].map((t) => t.id);
    expect(ids).toHaveLength(6);
    expect(new Set(ids).size).toBe(6);
    await Promise.all([...a, ...b].map((t) => classifyTicket(t, deps({ llm: noLlm }))));

    const [m1, m2] = await Promise.all([outbox.claim(100, 60_000), outbox.claim(100, 60_000)]);
    const all = [...m1, ...m2];
    expect(new Set(all.map((m) => m.id)).size).toBe(all.length);
    const d = { outbox, whatsapp: noWhatsApp, metrics: createMetrics(), log: silent, maxAttempts: 3 };
    await Promise.all(all.map((m) => sendMessage(m, d)));
    expect(await outbox.backlog()).toBe(0);
    expect((await pool.query("SELECT DISTINCT status FROM outbox")).rows).toEqual([{ status: "skipped" }]);
  });
});
