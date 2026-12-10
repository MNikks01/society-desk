// k6 run -e BASE_URL=http://localhost:3000 -e API_KEY=soc_... -e SECRET=<WHATSAPP_APP_SECRET> apps/api/load/k6.js
// Residents complaining on WhatsApp (signed webhooks, some redelivered) while the office watches the dashboard and the
// ticket list, and vendors close jobs.
import http from "k6/http";
import crypto from "k6/crypto";
import { check, sleep } from "k6";

const BASE = __ENV.BASE_URL || "http://localhost:3000";
const SECRET = __ENV.SECRET;
const AUTH = { headers: { authorization: `Bearer ${__ENV.API_KEY}`, "content-type": "application/json" } };
const NUMBER = "5550001";
const COMPLAINTS = [
  "Kitchen tap leaking since morning",
  "paani nahi aa raha 2 ghante se",
  "Lift stuck on 7th floor",
  "Garbage not collected from 5th floor",
  "Sparking from the switch board",
  "Loud music from the clubhouse",
];

export const options = {
  scenarios: {
    residents: { executor: "constant-arrival-rate", exec: "complain", rate: 40, timeUnit: "1s", duration: "40s", preAllocatedVUs: 40 },
    office: {
      executor: "ramping-vus",
      exec: "office",
      stages: [
        { duration: "10s", target: 40 },
        { duration: "30s", target: 40 },
        { duration: "5s", target: 0 },
      ],
    },
  },
  thresholds: {
    http_req_failed: ["rate<0.01"],
    "http_req_duration{scenario:residents}": ["p(95)<300"],
    "http_req_duration{scenario:office}": ["p(95)<300"],
  },
};

export function setup() {
  http.put(`${BASE}/v1/society`, JSON.stringify({ name: "Load Test CHS", waPhoneNumberId: NUMBER }), AUTH);
  for (const [name, phone, categories] of [
    ["Load Plumbing", "919700000001", ["plumbing", "water_supply"]],
    ["Load Electricals", "919700000002", ["electrical"]],
    ["Load Lifts", "919700000003", ["lift"]],
    ["Load Housekeeping", "919700000004", ["housekeeping", "noise"]],
  ])
    http.post(`${BASE}/v1/vendors`, JSON.stringify({ name, phone, categories }), AUTH);
}

function webhook(id, from, text) {
  const body = JSON.stringify({
    object: "whatsapp_business_account",
    entry: [
      { changes: [{ value: { metadata: { phone_number_id: NUMBER }, messages: [{ id, from, type: "text", text: { body: text } }] } }] },
    ],
  });
  const sig = crypto.hmac("sha256", SECRET, body, "hex");
  return http.post(`${BASE}/webhooks/whatsapp`, body, {
    headers: { "content-type": "application/json", "x-hub-signature-256": `sha256=${sig}` },
  });
}

export function complain() {
  const id = `wamid.k6.${__VU}.${__ITER}`;
  const from = `9198${String(Math.floor(Math.random() * 1e8)).padStart(8, "0")}`;
  const text = COMPLAINTS[Math.floor(Math.random() * COMPLAINTS.length)];
  check(webhook(id, from, text), { "webhook 200": (r) => r.status === 200 });
  if (__ITER % 10 === 0) webhook(id, from, text); // Meta redelivers some messages
}

export function office() {
  const res = http.batch([
    ["GET", `${BASE}/v1/dashboard`, null, AUTH],
    ["GET", `${BASE}/v1/tickets?open=true&limit=50`, null, AUTH],
    ["GET", `${BASE}/v1/tickets?breached=true&limit=50`, null, AUTH],
  ]);
  check(res[0], { "dashboard 200": (r) => r.status === 200 });
  check(res[1], { "tickets 200": (r) => r.status === 200 });
  sleep(0.5);
}
