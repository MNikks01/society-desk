/** Pure ticket rules: categories, priorities, SLAs, the rule classifier, vendor commands and message texts. */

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
export type Category = (typeof CATEGORIES)[number];

export const PRIORITIES = ["urgent", "high", "normal", "low"] as const;
export type Priority = (typeof PRIORITIES)[number];

export const STATUSES = ["new", "assigned", "in_progress", "resolved"] as const;
export type Status = (typeof STATUSES)[number];

/** Hours from the complaint to the fix, per priority. */
export const SLA_HOURS: Record<Priority, number> = { urgent: 2, high: 8, normal: 24, low: 72 };

export const LABELS: Record<Category, string> = {
  plumbing: "Plumbing",
  electrical: "Electrical",
  lift: "Lift",
  water_supply: "Water supply",
  security: "Security",
  housekeeping: "Housekeeping",
  pest_control: "Pest control",
  parking: "Parking",
  noise: "Noise",
  other: "Other",
};

export const slaDue = (createdAt: Date, p: Priority) => new Date(createdAt.getTime() + SLA_HOURS[p] * 3_600_000);

/** Indian mobiles as 12 digits (91 + 10); anything else as given, digits only. Undefined if it is not a phone number. */
export function normalizePhone(raw: string): string | undefined {
  const d = raw.replace(/\D/g, "").replace(/^0+/, "");
  if (/^[6-9]\d{9}$/.test(d)) return `91${d}`;
  return /^\d{8,15}$/.test(d) ? d : undefined;
}

// Keywords residents actually write, English and Hinglish. Order matters only for ties: the first category wins.
const KEYWORDS: [Category, RegExp][] = [
  ["lift", /\b(lift|elevator)s?\b/],
  [
    "water_supply",
    /\b(no water|water supply|water tank|tanker|low pressure|pressure|overhead tank|pump|motor|paani nahi|pani nahi|paani nhi|pani nhi)\b/,
  ],
  [
    "plumbing",
    /\b(leak\w*|seepage|tap|taps|pipe\w*|drain\w*|flush|toilet|commode|basin|sink|choke\w*|block\w* drain|geyser|nal|tapak\w*)\b/,
  ],
  [
    "electrical",
    /\b(light|lights|power|electric\w*|switch\w*|mcb|fuse|socket|wiring|spark\w*|short circuit|fan|bijli|current|inverter|meter)\b/,
  ],
  ["security", /\b(guard|gate|security|theft|stolen|thief|chor|stranger|cctv|intruder|watchman)\b/],
  ["pest_control", /\b(cockroach\w*|rat|rats|mice|mosquito\w*|termite\w*|pest\w*|bed ?bugs?|snake)\b/],
  ["housekeeping", /\b(garbage|kachra|trash|clean\w*|sweep\w*|dustbin|smell\w*|stink\w*|dirty|safai)\b/],
  ["parking", /\b(parking|parked|car blocked|blocking my car|vehicle blocked)\b/],
  ["noise", /\b(noise|noisy|loud|music|party|shor|drilling)\b/],
];

const URGENT = /\b(stuck|trapped|fire|smoke|gas leak|spark\w*|short circuit|shock|flood\w*|burst|emergency|snake|current lag\w*)\b/;
const HIGH = /\b(no water|paani nahi|pani nahi|power cut|no power|no light|leak\w*|theft|stolen|not working|band hai|kaam nahi)\b/;
const LOW = /\b(suggestion|whenever|not urgent|no hurry|when possible)\b/;

export interface Classification {
  category: Category;
  priority: Priority;
  /** One English line a vendor understands without reading the original. */
  summary: string;
}

/** Keyword classifier: the fallback when Claude is off or fails, and the baseline the model is measured against. */
export function classifyByRules(text: string): Classification {
  const t = text.toLowerCase();
  const scores = KEYWORDS.map(([c, re]) => [c, (t.match(new RegExp(re.source, "g")) ?? []).length] as const);
  const best = scores.reduce((a, b) => (b[1] > a[1] ? b : a), ["other", 0] as const);
  const category: Category = best[1] > 0 ? best[0] : "other";
  const priority: Priority = URGENT.test(t) ? "urgent" : HIGH.test(t) ? "high" : LOW.test(t) || category === "noise" ? "low" : "normal";
  const clean = text.replace(/\s+/g, " ").trim();
  return { category, priority, summary: clean.length > 120 ? `${clean.slice(0, 117)}...` : clean };
}

/** A vendor's reply: START 12 or DONE 12 (also "done #12", "completed 12"). Undefined when it is not a command. */
export function parseVendorCommand(text: string): { action: "start" | "done"; ticketId: number } | undefined {
  const m = /^\s*(start|started|on it|done|completed|fixed|resolved)\s*#?\s*(\d{1,12})\s*$/i.exec(text);
  if (!m) return undefined;
  const action = /^(start|started|on it)$/i.test(m[1]!) ? "start" : "done";
  return { action, ticketId: Number(m[2]) };
}

const time = (d: Date) =>
  d.toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

export const messages = {
  received: (id: number, c: Classification, due: Date, vendor: string | null) =>
    `Complaint #${id} registered: ${LABELS[c.category]}, ${c.priority} priority. ` +
    (vendor ? `${vendor} has been assigned. ` : "The office will assign someone. ") +
    `Target: fixed by ${time(due)}.`,
  job: (id: number, flat: string | null, c: Classification, due: Date) =>
    `New job #${id}${flat ? ` at flat ${flat}` : ""}: ${c.summary} (${c.priority}, due ${time(due)}). ` +
    `Reply START ${id} when you begin and DONE ${id} when it is fixed.`,
  started: (id: number, vendor: string) => `Update on complaint #${id}: ${vendor} has started work.`,
  resolved: (id: number) =>
    `Complaint #${id} is marked fixed. If it is still not fixed, message us again and a new complaint will be opened.`,
  unknownTicket: (id: number) => `Job #${id} is not one of your open jobs.`,
};
