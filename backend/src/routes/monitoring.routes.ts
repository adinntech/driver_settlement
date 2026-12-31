import { Router, type NextFunction, type Request, type Response } from "express";
import { authenticate, requireRole } from "../middleware/auth.js";
import { bankVersions, rsaUpdateDriverBank } from "../services/driverBankVersion.service.js";
import { monitoringDriver, monitoringDrivers, monitoringVehicles } from "../services/monitoring.service.js";
import { outstandingExport, paymentHistoryExport } from "../services/monitoringExport.service.js";
import { driverPaymentHistory } from "../services/paymentHistory.service.js";
import { sharedPayments } from "../middleware/workspace.js";
import { sendResponse } from "../utils/sendResponse.js";

// Monitoring (RSA and RBP): read-only, except RSA's versioned edit of a driver's bank details.
const wrap = (fn: (req: Request, res: Response) => Promise<void>) => (req: Request, res: Response, next: NextFunction) => fn(req, res).catch(next);
const q = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : undefined);
const n = (v: unknown) => (typeof v === "string" && /^\d+$/.test(v) ? Number(v) : undefined);
const query = (req: Request) => ({ q: q(req.query.q), vehicle: q(req.query.vehicle), from: q(req.query.from), to: q(req.query.to), page: n(req.query.page), limit: n(req.query.limit) });
const ok = (res: Response, msg: string, data: unknown) => res.status(200).json(sendResponse(true, msg, data));

const xlsx = async (res: Response, file: ReturnType<typeof outstandingExport>) => {
  const { filename, buffer } = await file;
  res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
  res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
  res.setHeader("Cache-Control", "no-store");
  res.end(buffer);
};

const router = Router();
router.use(authenticate, requireRole("RSA", "RBP"), sharedPayments); // a driver's campaigns and payments of both workspaces
router.get("/export", wrap(async (req, res) => xlsx(res, outstandingExport(query(req)))));
router.get("/drivers/:id/export", wrap(async (req, res) => xlsx(res, outstandingExport(query(req), String(req.params.id)))));
router.get("/payments/export", wrap(async (_req, res) => xlsx(res, paymentHistoryExport())));
router.get("/drivers/:id/payments", wrap(async (req, res) => void ok(res, "Payment history fetched", await driverPaymentHistory(String(req.params.id)))));
router.get("/drivers/:id/payments/export", wrap(async (req, res) => xlsx(res, paymentHistoryExport(String(req.params.id)))));
router.get("/vehicles", wrap(async (req, res) => void ok(res, "Vehicles fetched", await monitoringVehicles(q(req.query.q)))));
router.get("/drivers", wrap(async (req, res) => void ok(res, "Drivers fetched", await monitoringDrivers(query(req)))));
router.get("/drivers/:id", wrap(async (req, res) => void ok(res, "Driver history fetched", await monitoringDriver(String(req.params.id), query(req)))));
router.get("/drivers/:id/bank-versions", wrap(async (req, res) => void ok(res, "Bank versions fetched", await bankVersions(String(req.params.id)))));
router.put("/drivers/:id/bank", requireRole("RSA"), wrap(async (req, res) => void ok(res, "Bank details updated", await rsaUpdateDriverBank(String(req.params.id), req.body ?? {}, req.user!.username))));

export default router;
