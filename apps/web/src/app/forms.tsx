"use client";

import { useRouter } from "next/navigation";
import { useActionState, useEffect, useRef, type ReactNode } from "react";
import { CATEGORIES, label } from "@/lib/format";
import { addResident, addVendor, logTicket, saveSociety, type FormState } from "./actions";

export const input = "rounded-md border border-zinc-300 bg-transparent px-2 py-1 text-sm dark:border-zinc-700";
export const button =
  "rounded-md bg-zinc-900 px-3 py-1.5 text-sm font-medium text-white disabled:opacity-50 dark:bg-zinc-100 dark:text-zinc-900";
const box = "space-y-3 rounded-lg border border-zinc-200 p-4 dark:border-zinc-800";
const initial: FormState = { error: null, done: 0 };
const FormError = ({ text }: { text: string | null }) => (text ? <p className="text-sm text-red-600">{text}</p> : null);
export const Field = ({ name, children }: { name: string; children: ReactNode }) => (
  <label className="flex flex-col gap-1 text-sm">
    {name}
    {children}
  </label>
);

/** Reloads the server-rendered page on an interval, so the dashboard stays current on the office screen. */
export function AutoRefresh({ seconds }: { seconds: number }) {
  const router = useRouter();
  useEffect(() => {
    const t = setInterval(() => router.refresh(), seconds * 1000);
    return () => clearInterval(t);
  }, [router, seconds]);
  return null;
}

/** Resets a form after a successful save. */
function useReset(done: number) {
  const ref = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (done) ref.current?.reset();
  }, [done]);
  return ref;
}

export function LogTicketForm() {
  const [state, action, pending] = useActionState(logTicket, initial);
  return (
    <details className={box}>
      <summary className="cursor-pointer text-sm font-medium">Log a complaint made at the office</summary>
      <form action={action} className="space-y-3">
        <div className="flex flex-wrap gap-3">
          <Field name="Flat">
            <input name="flat" maxLength={20} placeholder="B-402" className={`${input} w-28`} />
          </Field>
          <Field name="Resident's WhatsApp (optional)">
            <input name="phone" maxLength={30} placeholder="98765 43210" className={`${input} w-48`} />
          </Field>
          <Field name="Logged by">
            <input name="by" required maxLength={100} className={`${input} w-48`} />
          </Field>
        </div>
        <Field name="Complaint">
          <textarea name="text" required minLength={3} rows={3} maxLength={4000} className={`${input} w-full`} />
        </Field>
        <button disabled={pending} className={button}>
          {pending ? "Logging…" : "Log complaint"}
        </button>
        <FormError text={state.error} />
      </form>
    </details>
  );
}

export function AddVendorForm() {
  const [state, action, pending] = useActionState(addVendor, initial);
  const ref = useReset(state.done);
  return (
    <form ref={ref} action={action} className={box}>
      <h2 className="text-lg font-semibold">Add a vendor</h2>
      <div className="flex flex-wrap gap-3">
        <Field name="Name">
          <input name="name" required maxLength={100} className={`${input} w-56`} />
        </Field>
        <Field name="WhatsApp number">
          <input name="phone" required maxLength={30} placeholder="98765 43210" className={`${input} w-48`} />
        </Field>
      </div>
      <fieldset className="flex flex-wrap gap-3 text-sm">
        <legend className="mb-1">Handles</legend>
        {CATEGORIES.map((c) => (
          <label key={c} className="flex items-center gap-1 capitalize">
            <input type="checkbox" name="categories" value={c} /> {label(c)}
          </label>
        ))}
      </fieldset>
      <button disabled={pending} className={button}>
        {pending ? "Adding…" : "Add vendor"}
      </button>
      <FormError text={state.error} />
    </form>
  );
}

export function AddResidentForm() {
  const [state, action, pending] = useActionState(addResident, initial);
  const ref = useReset(state.done);
  return (
    <form ref={ref} action={action} className={box}>
      <h2 className="text-lg font-semibold">Add or update a resident</h2>
      <div className="flex flex-wrap items-end gap-3">
        <Field name="Flat">
          <input name="flat" required maxLength={20} className={`${input} w-28`} />
        </Field>
        <Field name="Name">
          <input name="name" required maxLength={100} className={`${input} w-56`} />
        </Field>
        <Field name="WhatsApp number">
          <input name="phone" required maxLength={30} className={`${input} w-48`} />
        </Field>
        <button disabled={pending} className={button}>
          {pending ? "Saving…" : "Save resident"}
        </button>
      </div>
      <FormError text={state.error} />
    </form>
  );
}

export function SocietyForm({ name, waPhoneNumberId }: { name: string | null; waPhoneNumberId: string | null }) {
  const [state, action, pending] = useActionState(saveSociety, initial);
  return (
    <form action={action} className={box}>
      <h2 className="text-lg font-semibold">Society</h2>
      <div className="flex flex-wrap items-end gap-3">
        <Field name="Name">
          <input name="name" required maxLength={100} defaultValue={name ?? ""} className={`${input} w-64`} />
        </Field>
        <Field name="WhatsApp phone number ID (from Meta)">
          <input name="waPhoneNumberId" pattern="\d{5,30}" defaultValue={waPhoneNumberId ?? ""} className={`${input} w-56`} />
        </Field>
        <button disabled={pending} className={button}>
          {pending ? "Saving…" : "Save"}
        </button>
        {state.done > 0 && !state.error ? <span className="text-sm text-emerald-700">Saved</span> : null}
      </div>
      <FormError text={state.error} />
    </form>
  );
}
