"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { apiPost, apiPut, CreatedSchema, Id } from "@/lib/api";

export type FormState = { error: string | null; done: number };

const field = (form: FormData, name: string) => {
  const v = form.get(name);
  return typeof v === "string" ? v.trim() : "";
};
const optional = (form: FormData, name: string) => field(form, name) || undefined;
/** Sends the person back to the page with the API's message, for forms that have no form state. */
const back = (path: string, error: string): never => redirect(`${path}?error=${encodeURIComponent(error.slice(0, 300))}`);

/** A complaint made at the office or by phone, logged by staff. */
export async function logTicket(prev: FormState, form: FormData): Promise<FormState> {
  const res = await apiPost("/v1/tickets", {
    text: field(form, "text"),
    flat: optional(form, "flat"),
    phone: optional(form, "phone"),
    by: field(form, "by"),
  });
  if (!res.ok) return { ...prev, error: res.error };
  redirect(`/tickets/${CreatedSchema.parse(res.data).id}`);
}

/** Reassign, reprioritise, recategorise or change status; only the fields the person changed are sent. */
export async function updateTicket(form: FormData): Promise<void> {
  const id = Id.parse(form.get("id"));
  const path = `/tickets/${id}`;
  const changed = (name: string) => {
    const v = field(form, name);
    return v && v !== field(form, `was:${name}`) ? v : undefined;
  };
  const res = await apiPost(`/v1${path}`, {
    status: changed("status"),
    vendorId: changed("vendorId"),
    priority: changed("priority"),
    category: changed("category"),
    by: field(form, "by"),
  });
  if (!res.ok) back(path, res.error);
  revalidatePath(path);
  revalidatePath("/");
  redirect(path);
}

export async function addVendor(prev: FormState, form: FormData): Promise<FormState> {
  const categories = form.getAll("categories").filter((c): c is string => typeof c === "string");
  const res = await apiPost("/v1/vendors", { name: field(form, "name"), phone: field(form, "phone"), categories });
  if (!res.ok) return { ...prev, error: res.error };
  revalidatePath("/vendors");
  return { error: null, done: prev.done + 1 };
}

export async function setVendorActive(form: FormData): Promise<void> {
  const id = Id.parse(form.get("id"));
  const res = await apiPost(`/v1/vendors/${id}`, { active: field(form, "active") === "true" });
  if (!res.ok) back("/vendors", res.error);
  revalidatePath("/vendors");
  redirect("/vendors");
}

export async function addResident(prev: FormState, form: FormData): Promise<FormState> {
  const res = await apiPost("/v1/residents", { phone: field(form, "phone"), flat: field(form, "flat"), name: field(form, "name") });
  if (!res.ok) return { ...prev, error: res.error };
  revalidatePath("/residents");
  return { error: null, done: prev.done + 1 };
}

export async function saveSociety(prev: FormState, form: FormData): Promise<FormState> {
  const res = await apiPut("/v1/society", { name: field(form, "name"), waPhoneNumberId: field(form, "waPhoneNumberId") || null });
  if (!res.ok) return { ...prev, error: res.error };
  revalidatePath("/residents");
  return { error: null, done: prev.done + 1 };
}
