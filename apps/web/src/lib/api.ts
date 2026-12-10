import { z } from "zod";
import { CATEGORIES } from "./format";

const Env = z.object({
  API_URL: z.string().url().default("http://localhost:3000"),
  /** The team's API key. Read only on the server: pages and server actions call the API, the browser never does. */
  WEB_API_KEY: z.string().min(1).optional(),
});
const env = () => Env.parse({ API_URL: process.env.API_URL || undefined, WEB_API_KEY: process.env.WEB_API_KEY || undefined });

export const Id = z.coerce.number().int().positive().max(Number.MAX_SAFE_INTEGER);

export const Category = z.enum(CATEGORIES);
export const Priority = z.enum(["urgent", "high", "normal", "low"]);
export const Status = z.enum(["new", "assigned", "in_progress", "resolved"]);

export const TicketSummarySchema = z.object({
  id: z.number(),
  flat: z.string().nullable(),
  status: Status,
  category: Category.nullable(),
  priority: Priority.nullable(),
  summary: z.string().nullable(),
  vendor: z.object({ id: z.number(), name: z.string() }).nullable(),
  createdAt: z.string(),
  slaDueAt: z.string().nullable(),
  resolvedAt: z.string().nullable(),
  breached: z.boolean(),
});
export type TicketSummary = z.infer<typeof TicketSummarySchema>;
export const TicketListSchema = z.object({ tickets: z.array(TicketSummarySchema) });

export const TicketSchema = TicketSummarySchema.extend({
  source: z.enum(["whatsapp", "staff"]),
  phone: z.string().nullable(),
  text: z.string(),
  classifier: z.enum(["claude", "rules"]).nullable(),
  attempts: z.number(),
  error: z.string().nullable(),
  events: z.array(z.object({ kind: z.string(), detail: z.string(), actor: z.string(), at: z.string() })),
  messages: z.array(z.object({ to: z.string(), body: z.string(), status: z.string(), at: z.string() })),
});

export const VendorSchema = z.object({
  id: z.number(),
  name: z.string(),
  phone: z.string(),
  categories: z.array(Category),
  active: z.boolean(),
});
export const VendorListSchema = z.object({ vendors: z.array(VendorSchema) });
export const ResidentListSchema = z.object({
  residents: z.array(z.object({ id: z.number(), phone: z.string(), flat: z.string(), name: z.string() })),
});
export const SocietySchema = z.object({ name: z.string().nullable(), waPhoneNumberId: z.string().nullable() });

export const DashboardSchema = z.object({
  open: z.object({ new: z.number(), assigned: z.number(), inProgress: z.number(), unclassified: z.number() }),
  breachedOpen: z.number(),
  dueSoon: z.number(),
  resolved30d: z.number(),
  slaMet30d: z.number().nullable(),
  categories: z.array(z.object({ category: Category, open: z.number(), breached: z.number() })),
  vendors: z.array(
    z.object({
      id: z.number(),
      name: z.string(),
      open: z.number(),
      resolved30d: z.number(),
      slaMet30d: z.number().nullable(),
      medianHours: z.number().nullable(),
    }),
  ),
  attention: z.array(TicketSummarySchema),
});
export const CreatedSchema = z.object({ id: z.number() });

const ErrorBody = z.object({
  error: z.string(),
  issues: z.object({ formErrors: z.array(z.string()), fieldErrors: z.record(z.string(), z.array(z.string())) }).optional(),
});

export class NotConfigured extends Error {}
export const configured = () => Boolean(env().WEB_API_KEY);

async function call(path: string, init: RequestInit, fetchImpl: typeof fetch): Promise<Response> {
  const { API_URL, WEB_API_KEY } = env();
  if (!WEB_API_KEY) throw new NotConfigured("WEB_API_KEY is not set");
  return fetchImpl(new URL(path, API_URL), {
    ...init,
    cache: "no-store",
    signal: AbortSignal.timeout(5_000),
    headers: { authorization: `Bearer ${WEB_API_KEY}`, "content-type": "application/json", ...init.headers },
  });
}

/** Server-side GET validated against the contract above, so API drift fails here, not as a broken page. Null on 404. */
export async function apiGet<T>(path: string, schema: z.ZodType<T>, fetchImpl: typeof fetch = fetch): Promise<T | null> {
  const res = await call(path, {}, fetchImpl);
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`API ${res.status} for ${path}`);
  return schema.parse(await res.json());
}

/** Server-side POST for server actions. A 4xx comes back as its message so the form can show it; 5xx throws. */
export async function apiPost(
  path: string,
  body: unknown,
  fetchImpl: typeof fetch = fetch,
): Promise<{ ok: true; data: unknown } | { ok: false; error: string }> {
  return send("POST", path, body, fetchImpl);
}

export function apiPut(path: string, body: unknown, fetchImpl: typeof fetch = fetch) {
  return send("PUT", path, body, fetchImpl);
}

async function send(
  method: "POST" | "PUT",
  path: string,
  body: unknown,
  fetchImpl: typeof fetch,
): Promise<{ ok: true; data: unknown } | { ok: false; error: string }> {
  const res = await call(path, { method, body: JSON.stringify(body) }, fetchImpl);
  if (res.ok) return { ok: true, data: res.status === 204 ? null : await res.json() };
  if (res.status >= 500) throw new Error(`API ${res.status} for ${path}`);
  const parsed = ErrorBody.safeParse(await res.json().catch(() => null));
  if (!parsed.success) return { ok: false, error: `Request failed (${res.status})` };
  // A validation 400 names the fields at fault, e.g. "mobile: Invalid".
  const { error, issues } = parsed.data;
  const details = [...(issues?.formErrors ?? []), ...Object.entries(issues?.fieldErrors ?? {}).map(([f, ms]) => `${f}: ${ms.join(", ")}`)];
  return { ok: false, error: details.length ? details.join("; ") : error };
}
