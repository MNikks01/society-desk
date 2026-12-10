import Link from "next/link";
import { notFound } from "next/navigation";
import { apiGet, configured, Id, Priority, Status, TicketSchema, VendorListSchema } from "@/lib/api";
import { CATEGORIES, dueIn, label, when } from "@/lib/format";
import { updateTicket } from "../../actions";
import { button, Field, input } from "../../forms";
import { Badge, Empty, ErrorNote, NeedsKey, priorityTone, statusTone, Table, Td } from "../../ui";

export const dynamic = "force-dynamic";

export default async function TicketPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ error?: string | string[] }>;
}) {
  if (!configured()) return <NeedsKey />;
  const id = Id.safeParse((await params).id);
  if (!id.success) notFound();
  const [t, vendors] = await Promise.all([
    apiGet(`/v1/tickets/${id.data}`, TicketSchema),
    apiGet("/v1/vendors?limit=100", VendorListSchema),
  ]);
  if (!t) notFound();
  const { error } = await searchParams;
  const active = (vendors?.vendors ?? []).filter((v) => v.active);
  const matching = t.category ? active.filter((v) => v.categories.includes(t.category!)) : active;
  const others = active.filter((v) => !matching.includes(v));
  return (
    <div className="space-y-8">
      <section className="space-y-2">
        <Link href="/tickets" className="text-sm text-zinc-500 hover:underline">
          Tickets
        </Link>
        <h1 className="flex flex-wrap items-center gap-3 text-3xl font-semibold tracking-tight">
          #{t.id} {t.flat ? `· Flat ${t.flat}` : ""}
          <Badge tone={statusTone(t.status)}>{label(t.status)}</Badge>
          {t.priority ? <Badge tone={priorityTone(t.priority)}>{t.priority}</Badge> : null}
        </h1>
        <p className="text-sm text-zinc-500">
          {t.source === "whatsapp" ? `WhatsApp from +${t.phone}` : "Logged by staff"} · {when(t.createdAt)}
          {t.classifier ? ` · classified by ${t.classifier === "claude" ? "Claude" : "keyword rules"}` : ""}
        </p>
        <ErrorNote error={error} />
      </section>

      <div className="grid gap-8 md:grid-cols-2">
        <section className="space-y-3">
          <h2 className="text-xl font-semibold">Complaint</h2>
          <blockquote className="whitespace-pre-wrap rounded-lg bg-zinc-50 p-4 text-sm dark:bg-zinc-900">{t.text}</blockquote>
          {t.summary ? (
            <p className="text-sm">Summary for the vendor: {t.summary}</p>
          ) : (
            <p className="text-sm text-zinc-500">Classifying…</p>
          )}
          {t.error ? <p className="text-sm text-amber-700">{t.error}</p> : null}
          {t.slaDueAt ? (
            <p className={`text-sm ${t.breached ? "font-medium text-red-700" : ""}`}>
              Deadline {when(t.slaDueAt)}
              {t.status === "resolved"
                ? ` · fixed ${when(t.resolvedAt ?? t.slaDueAt)}, ${t.breached ? "after" : "within"} the SLA`
                : ` · ${dueIn(t.slaDueAt)}`}
            </p>
          ) : null}
        </section>

        <section className="space-y-3">
          <h2 className="text-xl font-semibold">Update</h2>
          {t.category && t.priority ? (
            <form action={updateTicket} className="space-y-3 rounded-lg border border-zinc-200 p-4 dark:border-zinc-800">
              <input type="hidden" name="id" value={t.id} />
              <input type="hidden" name="was:vendorId" value={t.vendor?.id ?? ""} />
              <input type="hidden" name="was:status" value={t.status} />
              <input type="hidden" name="was:priority" value={t.priority} />
              <input type="hidden" name="was:category" value={t.category} />
              <div className="flex flex-wrap gap-3">
                <Field name="Vendor">
                  <select name="vendorId" defaultValue={t.vendor?.id ?? ""} className={input}>
                    <option value="">Unassigned</option>
                    {[...matching, ...others].map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.name}
                        {matching.includes(v) ? "" : " (other trade)"}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field name="Status">
                  <select name="status" defaultValue={t.status} className={input}>
                    {Status.options.map((s) => (
                      <option key={s} value={s}>
                        {label(s)}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field name="Priority">
                  <select name="priority" defaultValue={t.priority} className={input}>
                    {Priority.options.map((p) => (
                      <option key={p} value={p}>
                        {p}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field name="Category">
                  <select name="category" defaultValue={t.category} className={input}>
                    {CATEGORIES.map((c) => (
                      <option key={c} value={c}>
                        {label(c)}
                      </option>
                    ))}
                  </select>
                </Field>
              </div>
              <Field name="Your name">
                <input name="by" required maxLength={100} className={`${input} w-56`} />
              </Field>
              <button className={button}>Save changes</button>
            </form>
          ) : (
            <p className="text-sm text-zinc-500">The ticket can be changed once it is classified.</p>
          )}
        </section>
      </div>

      <section className="space-y-3">
        <h2 className="text-xl font-semibold">Timeline</h2>
        <Table head={["When", "What", "By"]} empty={t.events.length ? undefined : <Empty cols={3}>Nothing yet.</Empty>}>
          {t.events.map((e, i) => (
            <tr key={i}>
              <Td className="whitespace-nowrap">{when(e.at)}</Td>
              <Td>{e.detail}</Td>
              <Td>{e.actor === "system" ? "Society Desk" : e.actor}</Td>
            </tr>
          ))}
        </Table>
      </section>

      <section className="space-y-3">
        <h2 className="text-xl font-semibold">WhatsApp messages</h2>
        <Table head={["When", "To", "Message", "Delivery"]} empty={t.messages.length ? undefined : <Empty cols={4}>None yet.</Empty>}>
          {t.messages.map((m, i) => (
            <tr key={i}>
              <Td className="whitespace-nowrap">{when(m.at)}</Td>
              <Td>+{m.to}</Td>
              <Td className="max-w-lg">{m.body}</Td>
              <Td>
                <Badge tone={m.status === "sent" ? "good" : m.status === "failed" ? "bad" : "neutral"}>{m.status}</Badge>
              </Td>
            </tr>
          ))}
        </Table>
      </section>
    </div>
  );
}
