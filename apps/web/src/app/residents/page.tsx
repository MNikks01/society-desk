import { apiGet, configured, ResidentListSchema, SocietySchema } from "@/lib/api";
import { AddResidentForm, SocietyForm } from "../forms";
import { Empty, NeedsKey, Table, Td } from "../ui";

export const dynamic = "force-dynamic";

export default async function ResidentsPage() {
  if (!configured()) return <NeedsKey />;
  const [society, list] = await Promise.all([apiGet("/v1/society", SocietySchema), apiGet("/v1/residents?limit=100", ResidentListSchema)]);
  const residents = list?.residents ?? [];
  return (
    <div className="space-y-6">
      <section className="space-y-2">
        <h1 className="text-3xl font-semibold tracking-tight">Society and residents</h1>
        <p className="max-w-2xl text-zinc-600 dark:text-zinc-400">
          Complaints from a known WhatsApp number are filed against the resident&apos;s flat. Unknown numbers still open a ticket; the
          office adds the flat.
        </p>
      </section>
      <SocietyForm name={society?.name ?? null} waPhoneNumberId={society?.waPhoneNumberId ?? null} />
      <AddResidentForm />
      <Table head={["Flat", "Name", "WhatsApp"]} empty={residents.length ? undefined : <Empty cols={3}>No residents yet.</Empty>}>
        {residents.map((r) => (
          <tr key={r.id}>
            <Td>{r.flat}</Td>
            <Td>{r.name}</Td>
            <Td>+{r.phone}</Td>
          </tr>
        ))}
      </Table>
    </div>
  );
}
