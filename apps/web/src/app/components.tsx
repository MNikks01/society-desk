import Link from "next/link";
import type { TicketSummary } from "@/lib/api";
import { dueIn, label, when } from "@/lib/format";
import { Badge, Empty, priorityTone, statusTone, Table, Td } from "./ui";

/** The ticket table used on the dashboard and the ticket list. */
export function TicketTable({ tickets, empty }: { tickets: TicketSummary[]; empty: string }) {
  return (
    <Table
      head={["#", "Flat", "Complaint", "Category", "Priority", "Vendor", "Status", "SLA"]}
      empty={tickets.length ? undefined : <Empty cols={8}>{empty}</Empty>}
    >
      {tickets.map((t) => (
        <tr key={t.id}>
          <Td>
            <Link href={`/tickets/${t.id}`} className="font-medium underline-offset-2 hover:underline">
              #{t.id}
            </Link>
          </Td>
          <Td>{t.flat ?? "—"}</Td>
          <Td className="max-w-sm">{t.summary ?? <span className="text-zinc-500">Classifying…</span>}</Td>
          <Td className="capitalize">{t.category ? label(t.category) : "—"}</Td>
          <Td>{t.priority ? <Badge tone={priorityTone(t.priority)}>{t.priority}</Badge> : "—"}</Td>
          <Td>{t.vendor?.name ?? <span className="text-amber-700">Unassigned</span>}</Td>
          <Td>
            <Badge tone={statusTone(t.status)}>{label(t.status)}</Badge>
          </Td>
          <Td className="whitespace-nowrap">
            {!t.slaDueAt ? (
              "—"
            ) : t.status === "resolved" ? (
              <Badge tone={t.breached ? "bad" : "good"}>{t.breached ? "missed" : "met"}</Badge>
            ) : (
              <span className={t.breached ? "font-medium text-red-700" : ""} title={when(t.slaDueAt)}>
                {dueIn(t.slaDueAt)}
              </span>
            )}
          </Td>
        </tr>
      ))}
    </Table>
  );
}

export const Stat = ({ title, value, tone = "" }: { title: string; value: string | number; tone?: string }) => (
  <div className="rounded-lg border border-zinc-200 p-4 dark:border-zinc-800">
    <p className="text-sm text-zinc-500">{title}</p>
    <p className={`text-2xl font-semibold ${tone}`}>{value}</p>
  </div>
);
