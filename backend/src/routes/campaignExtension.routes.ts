import { Router, type NextFunction, type Request, type Response } from "express";
import { receiveFile } from "../controllers/vehicle.controller.js";
import { authenticate, requireRole } from "../middleware/auth.js";
import { createBd, searchBd } from "../services/bdContact.service.js";
import { MAX_EXTENSION_PROOF_BYTES, cancelExtension, confirmCompletion, decideDelay, listDelays, listExpiring, requestExtension } from "../services/campaignExtension.service.js";
import { storeUpload } from "../services/storage.service.js";
import { AppError } from "../utils/AppError.js";
import { sendResponse } from "../utils/sendResponse.js";

const wrap = (fn: (req: Request, res: Response) => Promise<void>) => (req: Request, res: Response, next: NextFunction) => fn(req, res).catch(next);
const ok = (res: Response, message: string, data: unknown, code = 200) => void res.status(code).json(sendResponse(true, message, data));
const q = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : undefined);
const n = (v: unknown) => (typeof v === "string" && /^\d+$/.test(v) ? Number(v) : undefined);

// Expiring Campaigns: RBP completes or extends; RSOM decides vehicle delays (the budget that follows uses the existing approval routes).
const router = Router();
const RBP = requireRole("RBP");
const RSOM = requireRole("RSOM");
router.use(authenticate);
router.get("/expiring", RBP, wrap(async (req, res) => ok(res, "Expiring campaigns fetched", await listExpiring({ q: q(req.query.q) }))));
router.get("/expiring/count", RBP, wrap(async (_req, res) => ok(res, "Expiring campaign count fetched", { count: (await listExpiring({})).total })));
router.get("/bd", RBP, wrap(async (req, res) => ok(res, "BD list fetched", await searchBd(q(req.query.q) ?? ""))));
router.post("/bd", RBP, wrap(async (req, res) => ok(res, "BD added", await createBd(req.body, req.user!.username), 201)));
router.post("/proof", RBP, receiveFile, wrap(async (req, res) => {
  if (req.file && req.file.size > MAX_EXTENSION_PROOF_BYTES) throw new AppError("File is too large (maximum 1 MB)", 413);
  if (req.file && req.file.mimetype !== "application/pdf") throw new AppError("Proof of Extension must be a PDF", 400);
  ok(res, "File uploaded successfully", await storeUpload(req.file, "campaign-extensions"), 201);
}));
router.post("/attachments", RBP, receiveFile, wrap(async (req, res) => ok(res, "File uploaded successfully", await storeUpload(req.file, "campaign-extensions"), 201)));
router.post("/vehicles/:tvId/complete", RBP, wrap(async (req, res) => ok(res, "Campaign marked as completed", await confirmCompletion(String(req.params.tvId), req.user!.username))));
router.post("/vehicles/:tvId", RBP, wrap(async (req, res) => ok(res, "Request saved", await requestExtension(String(req.params.tvId), req.body, req.user!.username), 201)));
router.post("/:id/cancel", RBP, wrap(async (req, res) => ok(res, "Request cancelled", await cancelExtension(String(req.params.id), req.user!.username))));
router.get("/delays", RSOM, wrap(async (req, res) => ok(res, "Vehicle delays fetched", await listDelays({ status: q(req.query.status), q: q(req.query.q), page: n(req.query.page), limit: n(req.query.limit) }))));
router.post("/:id/approve", RSOM, wrap(async (req, res) => ok(res, "Vehicle delay approved", await decideDelay(String(req.params.id), true, req.body, req.user!.username))));
router.post("/:id/reject", RSOM, wrap(async (req, res) => ok(res, "Vehicle delay rejected", await decideDelay(String(req.params.id), false, req.body, req.user!.username))));
export default router;
