import { apiGet, configured, VendorListSchema } from "@/lib/api";
import { label } from "@/lib/format";
import { setVendorActive } from "../actions";
import { AddVendorForm } from "../forms";
import { Badge, Empty, ErrorNote, NeedsKey, Table, Td } from "../ui";

export const dynamic = "force-dynamic";

export default async function VendorsPage({ searchParams }: { searchParams: Promise<{ error?: string | string[] }> }) {
  if (!configured()) return <NeedsKey />;
  const list = await apiGet("/v1/vendors?limit=100", VendorListSchema);
  const vendors = list?.vendors ?? [];
  return (
    <div className="space-y-6">
      <section className="space-y-2">
        <h1 className="text-3xl font-semibold tracking-tight">Vendors</h1>
        <p className="max-w-2xl text-zinc-600 dark:text-zinc-400">
          New tickets go to the active vendor for the trade with the fewest open jobs. Vendors get each job on WhatsApp and reply START and
          DONE from the same number.
        </p>
        <ErrorNote error={(await searchParams).error} />
      </section>
      <Table
        head={["Vendor", "WhatsApp", "Handles", "Status", ""]}
        empty={vendors.length ? undefined : <Empty cols={5}>No vendors yet.</Empty>}
      >
        {vendors.map((v) => (
          <tr key={v.id}>
            <Td>{v.name}</Td>
            <Td>+{v.phone}</Td>
            <Td className="capitalize">{v.categories.map(label).join(", ")}</Td>
            <Td>
              <Badge tone={v.active ? "good" : "neutral"}>{v.active ? "active" : "paused"}</Badge>
            </Td>
            <Td>
              <form action={setVendorActive}>
                <input type="hidden" name="id" value={v.id} />
                <input type="hidden" name="active" value={String(!v.active)} />
                <button className="text-sm underline">{v.active ? "Pause" : "Resume"}</button>
              </form>
            </Td>
          </tr>
        ))}
      </Table>
      <AddVendorForm />
    </div>
  );
}
