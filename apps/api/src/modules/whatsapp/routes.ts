import { Router, type RequestHandler } from "express";
import type { Metrics } from "../../lib/metrics.js";
import type { SocietyRepository } from "../society/repository.js";
import { parseVendorCommand } from "../tickets/domain.js";
import type { TicketRepository } from "../tickets/repository.js";
import type { OutboxRepository } from "./outbox.js";
import { inboundMessages, verifySignature, WebhookPayload } from "./webhook.js";

export interface WhatsAppRouteDeps {
  society: SocietyRepository;
  tickets: TicketRepository;
  outbox: OutboxRepository;
  metrics: Metrics;
  /** Unset: the webhook answers 503, so nothing unsigned is ever accepted. */
  appSecret?: string | undefined;
  verifyToken?: string | undefined;
  json: RequestHandler;
  log: { warn(obj: object, msg: string): void };
}

const ASK_FOR_TEXT = "Please type your complaint in a message (with your flat number if you are writing from a new phone).";

/**
 * The WhatsApp Cloud API webhook. GET is Meta's subscription handshake. POST must carry a valid signature; each text
 * message becomes a ticket, or, from a registered vendor, a START/DONE command. Answering 200 quickly matters: Meta
 * retries anything else, and retries are deduplicated by message id.
 */
export function whatsappRoutes(d: WhatsAppRouteDeps): Router {
  const router = Router();

  router.get("/webhooks/whatsapp", (req, res) => {
    const { "hub.mode": mode, "hub.verify_token": token, "hub.challenge": challenge } = req.query;
    if (!d.verifyToken) return void res.status(503).json({ error: "WhatsApp is not configured" });
    if (mode !== "subscribe" || token !== d.verifyToken || typeof challenge !== "string" || !/^[\w-]{1,200}$/.test(challenge))
      return void res.status(403).json({ error: "Verification failed" });
    res.type("text/plain").send(challenge);
  });

  router.post("/webhooks/whatsapp", d.json, async (req, res) => {
    if (!d.appSecret) return void res.status(503).json({ error: "WhatsApp is not configured" });
    if (!verifySignature(req.rawBody, req.header("x-hub-signature-256"), d.appSecret))
      return void res.status(401).json({ error: "Invalid signature" });
    const parsed = WebhookPayload.safeParse(req.body);
    if (!parsed.success) return void res.status(400).json({ error: "Unrecognised payload" });
    let handled = 0;
    for (const m of inboundMessages(parsed.data)) {
      const owner = await d.society.ownerOfNumber(m.phoneNumberId);
      if (owner === undefined) {
        d.log.warn({ phoneNumberId: m.phoneNumberId }, "WhatsApp message for a number no society uses");
        continue;
      }
      d.metrics.whatsapp.inc({ direction: "in", status: "received" });
      handled++;
      if (!m.text) {
        await d.outbox.replyOnce(owner, m.messageId, m.from, ASK_FOR_TEXT);
        continue;
      }
      const cmd = parseVendorCommand(m.text);
      if (cmd && (await d.tickets.isVendor(owner, m.from))) {
        await d.tickets.vendorCommand(owner, m.messageId, m.from, cmd);
        continue;
      }
      await d.tickets.open(owner, { externalId: m.messageId, source: "whatsapp", phone: m.from, flat: null, text: m.text, actor: m.from });
    }
    res.json({ handled });
  });

  return router;
}
