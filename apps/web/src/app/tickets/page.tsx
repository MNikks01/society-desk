import Link from "next/link";
import { apiGet, Category, configured, Status, TicketListSchema } from "@/lib/api";
import { CATEGORIES, label } from "@/lib/format";
import { TicketTable } from "../components";
import { LogTicketForm } from "../forms";
import { NeedsKey } from "../ui";

export const dynamic = "force-dynamic";

type Search = { status?: string | string[]; category?: string | string[]; breached?: string | string[] };
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

const TABS = [
  { q: "", title: "All open" },
  { q: "breached=true", title: "Past SLA" },
  { q: "status=new", title: "Unassigned" },
  { q: "status=assigned", title: "Assigned" },
  { q: "status=in_progress", title: "In progress" },
  { q: "status=resolved", title: "Resolved" },
];

export default async function TicketsPage({ searchParams }: { searchParams: Promise<Search> }) {
  if (!configured()) return <NeedsKey />;
  const s = await searchParams;
  const status = Status.safeParse(one(s.status));
  const category = Category.safeParse(one(s.category));
  const breached = one(s.breached) === "true";
  const params = new URLSearchParams({ limit: "100" });
  if (status.success) params.set("status", status.data);
  if (category.success) params.set("category", category.data);
  if (breached) params.set("breached", "true");
  if (!status.success) params.set("open", "true");
  const list = await apiGet(`/v1/tickets?${params.toString()}`, TicketListSchema);
  const tickets = list?.tickets ?? [];
  const current = breached ? "breached=true" : status.success ? `status=${status.data}` : "";
  return (
    <div className="space-y-6">
      <h1 className="text-3xl font-semibold tracking-tight">Tickets</h1>
      <LogTicketForm />
      <nav className="flex flex-wrap gap-2 text-sm">
        {TABS.map((t) => (
          <Link
            key={t.q}
            href={`/tickets${t.q ? `?${t.q}` : ""}`}
            className={`rounded-md px-3 py-1 ${t.q === current ? "bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-900" : "bg-zinc-100 dark:bg-zinc-800"}`}
          >
            {t.title}
          </Link>
        ))}
      </nav>
      <form className="flex items-center gap-2 text-sm">
        {status.success ? <input type="hidden" name="status" value={status.data} /> : null}
        <label htmlFor="category">Category</label>
        <select id="category" name="category" defaultValue={category.success ? category.data : ""} className="rounded-md border px-2 py-1">
          <option value="">Any</option>
          {CATEGORIES.map((c) => (
            <option key={c} value={c}>
              {label(c)}
            </option>
          ))}
        </select>
        <button className="rounded-md border px-2 py-1">Filter</button>
      </form>
      <TicketTable tickets={tickets} empty="No tickets here." />
    </div>
  );
}
