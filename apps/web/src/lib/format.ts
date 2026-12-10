export const CATEGORIES = [
  "plumbing",
  "electrical",
  "lift",
  "water_supply",
  "security",
  "housekeeping",
  "pest_control",
  "parking",
  "noise",
  "other",
] as const;

const IST: Intl.DateTimeFormatOptions = { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" };

/** Times as the society office reads them: Indian time, e.g. "10 Dec, 6:00 pm". */
export const when = (iso: string) => new Date(iso).toLocaleString("en-IN", IST);

/** Status and category words as people say them: water_supply becomes "water supply". */
export const label = (s: string) => s.replaceAll("_", " ");

export const pct = (share: number | null) => (share === null ? "—" : `${Math.round(share * 100)}%`);

export const hours = (h: number | null) => (h === null ? "—" : h < 1 ? `${Math.round(h * 60)} min` : `${h.toFixed(1)} h`);

/** Time left to the SLA deadline, or how late it is: "in 3 h 10 min", "2 h 5 min late". */
export function dueIn(iso: string, now = Date.now()) {
  const mins = Math.round((new Date(iso).getTime() - now) / 60_000);
  const abs = Math.abs(mins);
  const span = abs >= 60 ? `${Math.floor(abs / 60)} h ${abs % 60} min` : `${abs} min`;
  return mins >= 0 ? `in ${span}` : `${span} late`;
}
