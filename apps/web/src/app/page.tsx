import { apiGet, configured, DashboardSchema } from "@/lib/api";
import { hours, label, pct } from "@/lib/format";
import { Stat, TicketTable } from "./components";
import { AutoRefresh } from "./forms";
import { Empty, NeedsKey, Table, Td } from "./ui";

export const dynamic = "force-dynamic";

export default async function DashboardPage() {
  if (!configured()) return <NeedsKey />;
  const d = await apiGet("/v1/dashboard", DashboardSchema);
  if (!d) return null;
  const open = d.open.new + d.open.assigned + d.open.inProgress;
  return (
    <div className="space-y-8">
      <AutoRefresh seconds={30} />
      <section className="space-y-2">
        <h1 className="text-3xl font-semibold tracking-tight">SLA dashboard</h1>
        <p className="max-w-2xl text-zinc-600 dark:text-zinc-400">
          Complaints residents send on WhatsApp are classified, assigned to the vendor for the job and tracked against a deadline set by
          their priority. Vendors reply START and DONE on WhatsApp; residents are told at each step.
        </p>
      </section>

      <section className="grid grid-cols-2 gap-3 md:grid-cols-5">
        <Stat title="Open" value={open} />
        <Stat title="Past SLA" value={d.breachedOpen} tone={d.breachedOpen ? "text-red-700" : ""} />
        <Stat title="Due in 2 hours" value={d.dueSoon} tone={d.dueSoon ? "text-amber-700" : ""} />
        <Stat title="Unassigned" value={d.open.new} tone={d.open.new ? "text-amber-700" : ""} />
        <Stat title="SLA met, 30 days" value={`${pct(d.slaMet30d)} of ${d.resolved30d}`} />
      </section>

      <section className="space-y-3">
        <h2 className="text-xl font-semibold">Needs attention</h2>
        <p className="text-sm text-zinc-500">Open tickets past their deadline or due within two hours, most urgent first.</p>
        <TicketTable tickets={d.attention} empty="Nothing is late or due soon." />
      </section>

      <div className="grid gap-8 md:grid-cols-2">
        <section className="space-y-3">
          <h2 className="text-xl font-semibold">Open by category</h2>
          <Table head={["Category", "Open", "Past SLA"]} empty={d.categories.length ? undefined : <Empty cols={3}>No open tickets.</Empty>}>
            {d.categories.map((c) => (
              <tr key={c.category}>
                <Td className="capitalize">{label(c.category)}</Td>
                <Td>{c.open}</Td>
                <Td className={c.breached ? "font-medium text-red-700" : ""}>{c.breached}</Td>
              </tr>
            ))}
          </Table>
        </section>
        <section className="space-y-3">
          <h2 className="text-xl font-semibold">Vendors, last 30 days</h2>
          <Table
            head={["Vendor", "Open", "Fixed", "On time", "Median fix"]}
            empty={d.vendors.length ? undefined : <Empty cols={5}>No vendors yet.</Empty>}
          >
            {d.vendors.map((v) => (
              <tr key={v.id}>
                <Td>{v.name}</Td>
                <Td>{v.open}</Td>
                <Td>{v.resolved30d}</Td>
                <Td>{pct(v.slaMet30d)}</Td>
                <Td>{hours(v.medianHours)}</Td>
              </tr>
            ))}
          </Table>
        </section>
      </div>
    </div>
  );
}
