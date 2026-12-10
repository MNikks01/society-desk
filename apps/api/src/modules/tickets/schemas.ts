import { z } from "zod";
import { normalizePhone, CATEGORIES, PRIORITIES, STATUSES } from "./domain.js";

const name = z.string().trim().min(1).max(100);
export const Phone = z
  .string()
  .max(30)
  .transform((s, ctx) => {
    const phone = normalizePhone(s);
    if (phone) return phone;
    ctx.addIssue({ code: "custom", message: "Not a phone number" });
    return z.NEVER;
  });

export const NewTicket = z.object({
  text: z.string().trim().min(3).max(4000),
  flat: z.string().trim().min(1).max(20).optional(),
  phone: Phone.optional(),
  by: name,
});

export const TicketUpdate = z
  .object({
    status: z.enum(STATUSES).optional(),
    vendorId: z.coerce.number().int().positive().optional(),
    priority: z.enum(PRIORITIES).optional(),
    category: z.enum(CATEGORIES).optional(),
    by: name,
  })
  .refine((u) => u.status ?? u.vendorId ?? u.priority ?? u.category, { message: "Nothing to change" });

export const TicketQuery = z.object({
  status: z.enum(STATUSES).optional(),
  category: z.enum(CATEGORIES).optional(),
  breached: z.stringbool().optional(),
  /** true: everything not yet resolved. */
  open: z.stringbool().optional(),
});

export const SocietyIn = z.object({
  name,
  waPhoneNumberId: z
    .string()
    .regex(/^\d{5,30}$/)
    .nullable()
    .default(null),
});

export const ResidentIn = z.object({ phone: Phone, flat: z.string().trim().min(1).max(20), name });

export const VendorIn = z.object({ name, phone: Phone, categories: z.array(z.enum(CATEGORIES)).min(1).max(CATEGORIES.length) });
export const VendorUpdate = z
  .object({ active: z.boolean().optional(), categories: z.array(z.enum(CATEGORIES)).min(1).max(CATEGORIES.length).optional() })
  .refine((u) => u.active !== undefined || u.categories !== undefined, { message: "Nothing to change" });
