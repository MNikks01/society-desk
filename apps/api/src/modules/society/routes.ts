import { Router, type RequestHandler } from "express";
import { IdParams, isUniqueViolation, PageQuery } from "../../lib/params.js";
import { ResidentIn, SocietyIn, VendorIn, VendorUpdate } from "../tickets/schemas.js";
import type { SocietyRepository } from "./repository.js";

export interface SocietyRouteDeps {
  repo: SocietyRepository;
  authenticate: RequestHandler;
  idempotency: RequestHandler;
}

/** Society setup: its WhatsApp number, the resident directory and the vendor list. */
export function societyRoutes({ repo, authenticate, idempotency }: SocietyRouteDeps): Router {
  const router = Router();

  router.get("/v1/society", authenticate, async (_req, res) => {
    res.json((await repo.get(res.locals.apiKeyId!)) ?? { name: null, waPhoneNumberId: null });
  });

  router.put("/v1/society", authenticate, async (req, res) => {
    const s = SocietyIn.parse(req.body);
    try {
      await repo.put(res.locals.apiKeyId!, s);
    } catch (err) {
      if (isUniqueViolation(err)) return void res.status(409).json({ error: "Another society uses that WhatsApp number" });
      throw err;
    }
    res.json(s);
  });

  router.get("/v1/residents", authenticate, async (req, res) => {
    const page = PageQuery.parse(req.query);
    res.json({ ...page, residents: await repo.residents(res.locals.apiKeyId!, page) });
  });

  router.post("/v1/residents", authenticate, async (req, res) => {
    res.json(await repo.upsertResident(res.locals.apiKeyId!, ResidentIn.parse(req.body)));
  });

  router.get("/v1/vendors", authenticate, async (req, res) => {
    const page = PageQuery.parse(req.query);
    res.json({ ...page, vendors: await repo.vendors(res.locals.apiKeyId!, page) });
  });

  router.post("/v1/vendors", authenticate, idempotency, async (req, res) => {
    try {
      res.status(201).json(await repo.createVendor(res.locals.apiKeyId!, VendorIn.parse(req.body)));
    } catch (err) {
      if (isUniqueViolation(err)) return void res.status(409).json({ error: "A vendor with that phone already exists" });
      throw err;
    }
  });

  router.post("/v1/vendors/:id", authenticate, async (req, res) => {
    const v = await repo.updateVendor(res.locals.apiKeyId!, IdParams.parse(req.params).id, VendorUpdate.parse(req.body));
    if (!v) return void res.status(404).json({ error: "Not found" });
    res.json(v);
  });

  return router;
}
