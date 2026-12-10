import { randomUUID } from "node:crypto";
import { Router, type RequestHandler } from "express";
import { IdParams, PageQuery } from "../../lib/params.js";
import type { TicketRepository } from "./repository.js";
import { NewTicket, TicketQuery, TicketUpdate } from "./schemas.js";

export interface TicketRouteDeps {
  repo: TicketRepository;
  authenticate: RequestHandler;
  idempotency: RequestHandler;
}

const UPDATE_ERRORS = {
  not_found: [404, "Not found"],
  unclassified: [409, "The ticket is still being classified"],
  bad_vendor: [422, "No active vendor with that id"],
} as const;

/** Tickets for the society office: log one by hand, list and filter, see the timeline, reassign and close. */
export function ticketRoutes({ repo, authenticate, idempotency }: TicketRouteDeps): Router {
  const router = Router();

  router.post("/v1/tickets", authenticate, idempotency, async (req, res) => {
    const t = NewTicket.parse(req.body);
    const r = await repo.open(res.locals.apiKeyId!, {
      externalId: `staff-${randomUUID()}`,
      source: "staff",
      phone: t.phone ?? null,
      flat: t.flat ?? null,
      text: t.text,
      actor: t.by,
    });
    res.status(201).json({ id: r.id });
  });

  router.get("/v1/tickets", authenticate, async (req, res) => {
    const page = PageQuery.parse(req.query);
    res.json({ ...page, tickets: await repo.list(res.locals.apiKeyId!, TicketQuery.parse(req.query), page) });
  });

  router.get("/v1/tickets/:id", authenticate, async (req, res) => {
    const t = await repo.get(res.locals.apiKeyId!, IdParams.parse(req.params).id);
    if (!t) return void res.status(404).json({ error: "Not found" });
    res.json(t);
  });

  router.post("/v1/tickets/:id", authenticate, async (req, res) => {
    const { id } = IdParams.parse(req.params);
    const result = await repo.update(res.locals.apiKeyId!, id, TicketUpdate.parse(req.body));
    if (result !== "ok") {
      const [status, error] = UPDATE_ERRORS[result];
      return void res.status(status).json({ error });
    }
    res.status(204).end();
  });

  router.get("/v1/dashboard", authenticate, async (_req, res) => {
    res.json(await repo.dashboard(res.locals.apiKeyId!));
  });

  return router;
}
