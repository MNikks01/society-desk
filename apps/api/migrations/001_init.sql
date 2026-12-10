CREATE TABLE api_keys (
  id          bigserial PRIMARY KEY,
  name        text NOT NULL,
  key_hash    char(64) NOT NULL UNIQUE,
  created_at  timestamptz NOT NULL DEFAULT now(),
  revoked_at  timestamptz
);

-- One society per API key. wa_phone_number_id is the WhatsApp Business number residents write to; the webhook uses it
-- to find the society a message belongs to.
CREATE TABLE societies (
  api_key_id          bigint PRIMARY KEY REFERENCES api_keys(id),
  name                text NOT NULL,
  wa_phone_number_id  text UNIQUE,
  updated_at          timestamptz NOT NULL DEFAULT now()
);

-- Phones are E.164 digits without '+'. A complaint from an unknown phone still becomes a ticket, without a flat.
CREATE TABLE residents (
  id          bigserial PRIMARY KEY,
  api_key_id  bigint NOT NULL REFERENCES api_keys(id),
  phone       text NOT NULL,
  flat        text NOT NULL,
  name        text NOT NULL,
  UNIQUE (api_key_id, phone)
);

CREATE TABLE vendors (
  id          bigserial PRIMARY KEY,
  api_key_id  bigint NOT NULL REFERENCES api_keys(id),
  name        text NOT NULL,
  phone       text NOT NULL,
  categories  text[] NOT NULL,
  active      boolean NOT NULL DEFAULT true,
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (api_key_id, phone)
);
CREATE INDEX vendors_categories_idx ON vendors USING gin (categories) WHERE active;

-- One complaint. Until classified_at is set the row doubles as the classification job (attempts, run_after,
-- locked_until). external_id is the WhatsApp message id, so a redelivered webhook does not open a second ticket.
CREATE TABLE tickets (
  id              bigserial PRIMARY KEY,
  api_key_id      bigint NOT NULL REFERENCES api_keys(id),
  external_id     text NOT NULL,
  source          text NOT NULL CHECK (source IN ('whatsapp', 'staff')),
  phone           text,
  flat            text,
  text            text NOT NULL,
  status          text NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'assigned', 'in_progress', 'resolved')),
  category        text,
  priority        text CHECK (priority IN ('urgent', 'high', 'normal', 'low')),
  summary         text,
  classifier      text CHECK (classifier IN ('claude', 'rules')),
  vendor_id       bigint REFERENCES vendors(id),
  sla_due_at      timestamptz,
  created_at      timestamptz NOT NULL DEFAULT now(),
  classified_at   timestamptz,
  assigned_at     timestamptz,
  resolved_at     timestamptz,
  attempts        int NOT NULL DEFAULT 0,
  run_after       timestamptz NOT NULL DEFAULT now(),
  locked_until    timestamptz,
  error           text,
  UNIQUE (api_key_id, external_id)
);
CREATE INDEX tickets_unclassified_idx ON tickets (run_after) WHERE classified_at IS NULL;
CREATE INDEX tickets_list_idx ON tickets (api_key_id, status, id DESC);
CREATE INDEX tickets_open_sla_idx ON tickets (api_key_id, sla_due_at) WHERE status <> 'resolved';
CREATE INDEX tickets_vendor_idx ON tickets (vendor_id) WHERE vendor_id IS NOT NULL;

-- Everything that happened to a ticket, for the timeline and the audit trail.
CREATE TABLE ticket_events (
  id          bigserial PRIMARY KEY,
  ticket_id   bigint NOT NULL REFERENCES tickets(id),
  kind        text NOT NULL,
  detail      text NOT NULL,
  actor       text NOT NULL,
  at          timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ticket_events_ticket_idx ON ticket_events (ticket_id, id);

-- Outbound WhatsApp messages, sent by the worker. Rows are written in the same transaction as the change they report.
CREATE TABLE outbox (
  id            bigserial PRIMARY KEY,
  api_key_id    bigint NOT NULL REFERENCES api_keys(id),
  ticket_id     bigint REFERENCES tickets(id),
  to_phone      text NOT NULL,
  body          text NOT NULL,
  status        text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'sending', 'sent', 'skipped', 'failed')),
  attempts      int NOT NULL DEFAULT 0,
  run_after     timestamptz NOT NULL DEFAULT now(),
  locked_until  timestamptz,
  provider_id   text,
  error         text,
  created_at    timestamptz NOT NULL DEFAULT now(),
  sent_at       timestamptz
);
CREATE INDEX outbox_due_idx ON outbox (run_after) WHERE status IN ('queued', 'sending');
CREATE INDEX outbox_ticket_idx ON outbox (ticket_id);

-- WhatsApp message ids already handled, so a redelivered webhook does not run a vendor's START or DONE twice.
CREATE TABLE webhook_messages (
  api_key_id  bigint NOT NULL REFERENCES api_keys(id),
  message_id  text NOT NULL,
  at          timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (api_key_id, message_id)
);
