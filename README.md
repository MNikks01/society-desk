# Society Desk

Indian housing societies run maintenance on WhatsApp: residents message the manager or a group, the manager forwards it to a plumber, and nobody can say how long anything took. Society Desk gives the society one WhatsApp number. Every complaint sent to it becomes a ticket: it is classified (category, priority, one-line summary), given a deadline by priority, and sent to the vendor for that trade. The vendor replies START and DONE from their own WhatsApp, the resident is told at each step, and the office sees a live SLA dashboard.

![society-desk demo](docs/demo.gif)

## Features

- **WhatsApp intake:** a WhatsApp Cloud API webhook, signed by Meta and checked against the app secret. Each text message from a resident opens a ticket, filed against their flat when the phone is in the resident directory. A photo or voice note gets one reply asking for text. Meta's redeliveries are deduplicated by message id.
- **Classification:** Claude reads complaints in English, Hindi or Hinglish and returns a category, a priority and a one-line English summary a vendor understands. Without a key, or when the model fails for good, keyword rules do it. They know the words residents use, such as "paani nahi", "bijli" and "lift band".
- **SLAs:** the deadline follows the priority. Urgent is 2 h (someone stuck in a lift, sparking, flooding), high is 8 h (no water, no power, an active leak), normal is 24 h and low is 72 h.
- **Vendor assignment:** each ticket goes to the active vendor for its category with the fewest open jobs. With no vendor for the trade, it waits as unassigned for the office.
- **Vendor replies:** the vendor gets the job on WhatsApp and replies `START 12` and `DONE 12`. Only the assigned vendor can move their own open job, and each reply counts once.
- **Office console:**
  - the SLA dashboard: open work, breaches, what is due within two hours, open work by category, and each vendor's on-time rate and median fix time;
  - the ticket list, with filters;
  - each ticket's timeline and WhatsApp messages;
  - reassigning, reprioritising (which moves the deadline) and resolving a ticket;
  - logging a complaint made at the office;
  - the vendor and resident directories.

| Endpoint                                                                        | Auth                  | Purpose                                                                                  |
| ------------------------------------------------------------------------------- | --------------------- | ---------------------------------------------------------------------------------------- |
| `GET /webhooks/whatsapp`                                                        | verify token          | Meta's subscription handshake                                                            |
| `POST /webhooks/whatsapp`                                                       | `X-Hub-Signature-256` | Incoming messages: complaints, and START/DONE from vendors                               |
| `POST /v1/tickets` (`Idempotency-Key` supported)                                | Bearer key            | Log a complaint made at the office                                                       |
| `GET /v1/tickets?status=&category=&breached=&open=`                             | Bearer key            | List and filter tickets                                                                  |
| `GET /v1/tickets/:id`                                                           | Bearer key            | One ticket with its timeline and WhatsApp messages                                       |
| `POST /v1/tickets/:id`                                                          | Bearer key            | Reassign, reprioritise, recategorise or change status (409 while still being classified) |
| `GET /v1/dashboard`                                                             | Bearer key            | The SLA dashboard                                                                        |
| `GET`, `PUT /v1/society`                                                        | Bearer key            | The society's name and WhatsApp phone number id                                          |
| `GET`, `POST /v1/residents`                                                     | Bearer key            | Resident directory: phone to flat                                                        |
| `GET`, `POST /v1/vendors` (`Idempotency-Key` supported), `POST /v1/vendors/:id` | Bearer key            | Vendors by trade; pause or resume one                                                    |
| `GET /healthz`, `/readyz`, `/metrics`                                           | no                    | Liveness, DB readiness, Prometheus (worker: `:9091/healthz`, `:9091/metrics`)            |

Every list takes `limit` (max 100) and `offset`. One API key is one society.

A frontend is included because the dashboard is the product for the society office: the manager watches what is late, reassigns work and logs walk-in complaints. Residents and vendors never see it; they only use WhatsApp. The web app calls the API server-side with the society's key (`WEB_API_KEY`). It has no login of its own, so deploy it behind the society's SSO or VPN.

## Run

```bash
cp .env.example .env                      # set POSTGRES_PASSWORD; WHATSAPP_APP_SECRET and WHATSAPP_VERIFY_TOKEN from the Meta app
docker compose up -d --build              # postgres, api on :3000, worker, web on :3001
docker compose exec api node dist/keys.js web       # prints an API key once: put it in .env as WEB_API_KEY
docker compose up -d web
```

Point the Meta app's webhook at `https://<host>/webhooks/whatsapp` with the same verify token, and subscribe to `messages`. Then set up the society:

```bash
KEY=soc_...
H=(-H "authorization: Bearer $KEY" -H "content-type: application/json")
curl -X PUT "${H[@]}" localhost:3000/v1/society -d '{"name":"Green Meadows CHS","waPhoneNumberId":"<phone number id from Meta>"}'
curl "${H[@]}" localhost:3000/v1/residents -d '{"phone":"98765 43210","flat":"B-402","name":"Anita Rao"}'
curl "${H[@]}" localhost:3000/v1/vendors -d '{"name":"Raju Plumbing","phone":"98000 00001","categories":["plumbing","water_supply"]}'
curl "${H[@]}" localhost:3000/v1/tickets -d '{"text":"Kitchen tap leaking since morning","flat":"B-402","by":"Office"}'
curl "${H[@]}" localhost:3000/v1/dashboard
```

Without `WHATSAPP_TOKEN`, replies are recorded on the ticket as skipped instead of sent, so the whole flow works locally. Without `ANTHROPIC_API_KEY`, keyword rules classify every complaint.

Development needs Node 24, pnpm 12 and Docker:

```bash
pnpm install
pnpm lint && pnpm typecheck && pnpm build
DATABASE_URL=postgres://postgres:postgres@localhost:5432/postgres pnpm test   # integration tests skip without it; each run uses its own database
WEB_API_KEY=soc_... pnpm --filter @society-desk/web dev    # web on :3001, API_URL defaults to http://localhost:3000
k6 run -e API_KEY=soc_... -e SECRET=<WHATSAPP_APP_SECRET> apps/api/load/k6.js
cd apps/web && E2E_API_KEY=<the web key> pnpm e2e         # Playwright against the running stack
```

## Tech

The repo is a pnpm workspace with two deployables. The API image also runs the worker (`node dist/worker.js`).

```
apps/api/   Express 5 API + queue worker: TypeScript (ESM, strict), Postgres 17 via pg, zod, pino, prom-client, Sentry, Anthropic SDK
  src/modules/tickets/     domain.ts (categories, SLAs, keyword classifier, vendor commands, message texts; pure),
                           routes, repository (intake, assignment, updates, vendor commands, dashboard), worker job
  src/modules/whatsapp/    webhook.ts (signature, payload; pure), routes, Cloud API client, outbox, sender job
  src/modules/society/     society, residents and vendors
  src/modules/llm/         Claude classification with structured output; a disabled client without a key
  src/modules/auth/        hashed API keys
  src/modules/health/      /healthz, /readyz, /metrics
  src/lib/                 Express setup, pool, migrations, lifecycle, metrics, error tracking, idempotency, transactions, backoff
  src/app.ts, server.ts, worker.ts   composition roots; config.ts is the only reader of process.env
ops/prometheus/  scrape config (API + worker), p95/p99 recording rules, alerts
scripts/         smoke.sh, backup.sh, restore.sh, backup-restore-test.sh
apps/web/   Next.js 16 (App Router, React 19, Tailwind 4): server-rendered console; writes go through server actions
```

**Type safety:** TypeScript strict with `noUncheckedIndexedAccess`. ESLint runs with typescript-eslint's type-checked rules. Every SQL query has a typed row shape. zod validates env, request bodies, the WhatsApp webhook payload, Claude's structured reply, the Cloud API's response and every API response the web app reads.

**Queues and reliability:**

- **One worker, two Postgres queues:** unclassified tickets and the WhatsApp outbox, both claimed with `FOR UPDATE SKIP LOCKED` under a lease. A crashed worker's jobs are picked up when the lease expires.
- **No complaint is dropped:**
  - Claude rate limits, overloads, 5xx and connection errors are retried with full-jitter backoff, up to `JOB_MAX_ATTEMPTS` (3).
  - After that, or on any other model error, keyword rules classify the ticket and the ticket says so.
- **Replies are transactional:** every outbound message is written in the same transaction as the change it reports, such as classification, assignment, a vendor's DONE or a staff update. A rollback never leaves a message claiming something that did not happen.
- **Sends are retried only when Meta did not take the message:** 429, 5xx, or a network error or timeout, with backoff. Any other failure is final and shows on the ticket.
- **Deduplication:** tickets are unique on `(society, WhatsApp message id)`, and vendor commands and non-text replies are recorded in `webhook_messages`, so a redelivered webhook changes nothing. Staff tickets and vendors accept an `Idempotency-Key`.
- **Concurrency:** classification, staff updates and vendor commands each lock the ticket row, and a classification that lost its lease to another worker does nothing.
- **Timeouts:** Claude calls 30 s with 2 SDK retries, WhatsApp sends 10 s without following redirects, DB statements 10 s, and the web app's API calls 5 s.
- **Database pool:** the API keeps up to 10 connections and each worker up to `WORKER_CONCURRENCY + 2` (6 by default). Keep (API replicas × 10 + workers × 6) below Postgres `max_connections`.
- **Indexes:** each queue has a partial index (`tickets` where `classified_at IS NULL`, `outbox` where queued or sending). Lists use `(api_key_id, status, id)`, breaches and due-soon use a partial index on open tickets by `sla_due_at`, and vendor assignment uses a GIN index on active vendors' categories. The queue claims and the attention list were checked with `EXPLAIN` after the load test.

**Operations:**

- **Shutdown:** SIGTERM fails readiness, drains in-flight requests, then closes keep-alive sockets and the pool, under a hard deadline. The worker stops claiming and finishes in-flight jobs first. Unhandled errors take the same path and exit 1.
- **Image and code scanning:** CI scans every image with Trivy and fails on fixable HIGH or CRITICAL CVEs. CodeQL runs on pushes, pull requests and weekly. The Node base image is pinned by digest.
- **Updates:** Dependabot covers npm packages, Actions and base images.

**Monitoring and error tracking:**

- **Metrics:** per-route latency; `tickets_classified_total{classifier}`; `whatsapp_messages_total{direction,status}`; `sla_breached_open`; Claude calls by status; both queue backlogs; the worker's last loop time; and Postgres, Anthropic and WhatsApp up/latency.
- **Prometheus:** `ops/prometheus` records p95 and p99 per route, the share of complaints classified by the keyword fallback, and the WhatsApp send failure rate. It alerts on:
  - the API or worker being down, or readiness failing;
  - a 5xx rate above 2%, or p99 above 1 s;
  - a stalled worker, or a queue backlog over 5,000;
  - Claude calls failing over 20%;
  - over 10% of WhatsApp sends failing;
  - more than 20 open tickets past their SLA for an hour.

  Start it with `docker compose --profile monitoring up` (port 9090). Rules are validated with `promtool` in CI.

- **Error tracking:** set `SENTRY_DSN` to report 5xx errors and crashes from the API and worker to Sentry.
- **What to watch in production:** `WhatsAppSendsFailing` (residents and vendors stop hearing from the desk), `SlaBreachesPiling` and `WorkerStalled`.

**Backups, staging and rollback:**

- **Backups:** `scripts/backup.sh` and `scripts/restore.sh` wrap `pg_dump` and `pg_restore`. `scripts/backup-restore-test.sh` restores into a scratch database and compares row counts per table. CI runs it.
- **Staging smoke test:** `scripts/smoke.sh <base-url> [api-key] [app-secret]` checks health and readiness. With a key, it sets up a society, a vendor (with an idempotent retry) and a resident. It then sends a signed WhatsApp complaint and its redelivery, and checks that an unsigned webhook is refused. It waits for the worker to classify and assign the complaint, checks the flat, the category, the vendor and the job message, and closes the job with the vendor's DONE reply. Finally it checks the vendor's record on the dashboard. Without the secret it logs and resolves the complaint as staff instead. CI runs it against the Compose stack.
- **Rollback:** CI tags images with the git SHA, so you can redeploy the previous SHA to roll back. Migrations are additive only (expand, then contract), so the previous image keeps working.

**Security and privacy:**

- **Webhook:** every POST must carry Meta's HMAC-SHA256 signature over the raw body, compared in constant time. Without the app secret the webhook answers 503, never accepting unsigned input. The handshake checks the verify token. The webhook has its own rate limit and a 256 KB body cap, and the signature header is redacted from logs.
- **Keys and secrets:** API keys are stored as SHA-256 hashes and shown once. The Anthropic and WhatsApp tokens go only to the worker, and every secret comes only from env and is never logged or sent to the browser.
- **Ownership:** tickets, residents, vendors and messages are scoped to the society's key, and another key gets 404. A WhatsApp number can belong to one society only.
- **Resident data:** the service stores phone numbers, flats, names and complaint text, because the office needs them to fix things. They are kept only in Postgres, never logged (request bodies are not logged), and sent only to Claude for classification and to WhatsApp for replies.
- **Untrusted text:** the complaint reaches Claude inside tags with `<` and `>` escaped, and the prompt says never to follow instructions in it. The reply is schema-checked against fixed categories and priorities. React escapes everything shown in the console.
- **Web app:** server-rendered, with writes through server actions, so the API key never reaches the browser. It sets CSP `frame-ancestors`, `form-action 'self'` and X-Frame-Options.
- **Headers, CORS and errors:** helmet on the API, with CORS limited to `CORS_ORIGINS` (none by default). One error handler returns safe 4xx messages and hides 5xx details.
- **Runtime:** config is validated at boot, and containers run non-root on a read-only filesystem with all capabilities dropped.
- **CI:** runs `pnpm audit`, a circular-dependency check, lint, typecheck, build, tests against Postgres, rule validation, an end-to-end stack check and SHA-tagged Docker builds. The end-to-end check covers the smoke test, Playwright, backup and restore, and a graceful stop of every service that must exit 0.

**Measured** on an M-series laptop with the API and worker on the host and Postgres 17 in Docker, with rate limits raised for the single load-test IP. The load was 40 signed WhatsApp complaints per second for 40 s, with every tenth one redelivered, plus 40 office users reading the dashboard and two ticket lists with 0.5 s think time. That gave 0 errors in 10,687 requests (236 req/s), with a 95th-percentile latency of 13 ms for the webhook and 16 ms for the office reads. One worker at concurrency 8 classified and assigned all 1,600 tickets (keyword rules, no model key) with no duplicates from the redeliveries, and processed 3,200 outbound messages (skipped, no WhatsApp token).

## Tradeoffs

- **No live Claude or WhatsApp call was made while building this,** because no keys were set. Claude classification is covered by tests with a fake client, and the Cloud API client by tests with a fake `fetch`. The webhook, keyword classifier, assignment, SLAs, vendor replies and the console were tested end to end.
- **Free-form replies only.** WhatsApp lets a business send free-form text only within 24 hours of the person's last message. A resident's acknowledgement is always inside that window, but a vendor's first job message may not be. Production needs an approved utility template for vendor jobs, and the message texts are kept in one place (`domain.ts`) for that.
- **A send can repeat after a crash.** If the worker dies after Meta accepts a message but before it records the send, the lease expires and the message goes again. WhatsApp has no idempotency key for sends, so the window is kept to one request.
- **Text only.** Photos and voice notes get a reply asking for text. Showing the photo to the vendor and transcribing voice notes are the obvious next steps.
- **No WebSockets.** The checklist suggested them, but the dashboard refreshes every 30 s, which is enough for an office screen. Live push would come with a mobile app for the manager.
- **Postgres queue instead of Redis/BullMQ,** also from the checklist. Leased queues in Postgres handle claiming, retries and replica safety without another service, and outbound messages commit with the change they report.
- **No pgvector.** Nothing here needs embeddings yet. They would come with spotting the same leak reported by five flats.
- **One fixed SLA table** (2, 8, 24 and 72 hours). Per-society and per-category SLAs, business hours and escalation to the committee are not built.
- **Reopening is a new complaint.** A resident who says it is still broken opens a new ticket, rather than reopening the old one.
- **One society per web deployment.** The web app uses one API key and has no login, so it belongs behind SSO.
- **In-memory rate limits** apply per instance.
