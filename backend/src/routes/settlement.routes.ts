import { Router, type NextFunction, type Request, type Response } from "express";
import { authenticate, requireRole } from "../middleware/auth.js";
import { inPaymentWorkspace, inVehicleWorkspace, sharedPayments } from "../middleware/workspace.js";
import {
  addPaymentReference,
  approvedForExport, checkAdvanceEligibility, completeBulk, completeSettlement, editContext, editSettlement, getSettlement, listEligibleProjects, listSettlements, paymentsForExport, resubmitSettlement, reviewSettlement, settlementContext,
  settlementOptions, submitSettlement, viewBudget, viewDriver,
} from "../services/settlement.service.js";
import { accountsExport, approvedPaymentRows, driverListRows, driverSalaryPdf, driverSalaryRows, reportWorkbook, settlementDetailWorkbook, vehicleMisRows } from "../services/settlementReports.service.js";
import { paymentDetailsPdf, settlementSuspense, settlementSuspenseExcel, settlementSuspensePdf } from "../services/paymentDetailsPdf.service.js";
import { projectSuspenseExport, settlementSuspenseExport } from "../services/suspenseRecordsExport.service.js";
import { cancelCarryForward, carryForwardsOf, markCarryForward } from "../services/carryForward.service.js";
import { correctEntry, createHistorical, deleteDraft, listHistorical, submitDraft, updateDraft } from "../services/historicalSuspense.service.js";
import { listOnRoadVehicles } from "../services/onRoad.service.js";
import { onRoadWorkbook } from "../services/onRoadExport.service.js";
import { MAX_PROOF_BYTES, storeUpload } from "../services/storage.service.js";
import { receiveFile } from "../controllers/vehicle.controller.js";
import { sendResponse } from "../utils/sendResponse.js";
import { AppError } from "../utils/AppError.js";
import { businessAt } from "../utils/businessDate.js";

/**
 * Settlement payments (daily vehicle payments + final driver settlements).
 *   RBP: create / resubmit / edit pending, reports · RSOM: decide DAILY · RSO: decide FINAL + reports + salary PDF · RSA: create / resubmit / edit pending, queue, export, complete.
 */
const wrap = (fn: (req: Request, res: Response) => Promise<void>) => (req: Request, res: Response, next: NextFunction) => fn(req, res).catch(next);
const q = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : undefined);
const n = (v: unknown) => (typeof v === "string" && /^\d+$/.test(v) ? Number(v) : undefined);
const ok = (res: Response, msg: string, data: unknown, code = 200) => res.status(code).json(sendResponse(true, msg, data));
/** A ready-named PDF / workbook download. */
const sendFile = (res: Response, r: { name: string; buffer: Buffer }) => {
  res.setHeader("Content-Type", r.name.endsWith(".pdf") ? "application/pdf" : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
  res.setHeader("Content-Disposition", `attachment; filename="${r.name}"`);
  res.setHeader("Cache-Control", "no-store");
  res.end(r.buffer);
};
const xlsx = (res: Response, name: string, buf: Buffer) => {
  const stamp = new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
  res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
  res.setHeader("Content-Disposition", `attachment; filename="${name}-${stamp}.xlsx"`);
  res.setHeader("Cache-Control", "no-store");
  res.end(buf);
};
const reportQ = (req: Request) => ({ projectType: q(req.query.projectType), from: q(req.query.from), to: q(req.query.to), category: q(req.query.category), q: q(req.query.q) });

const router = Router();
router.use(authenticate);
// Payments are common to both workspaces. A request for one payment runs in the workspace of its project, so everything behind it
// (project, budget, allotment) is found; lists, exports and payment reports read across both. Choosing a project to pay stays within
// the signed-in workspace; a project vehicle of the other one opens read-only, and only when it already has payments.
router.param("id", inPaymentWorkspace);
router.param("tvId", inVehicleWorkspace);
const ALL = requireRole("RBP", "RSOM", "RSO", "RSA");

router.get("/options", ALL, wrap(async (_req, res) => void ok(res, "Options fetched", settlementOptions())));

// ---- RBP: project picker + read-only side panels + submit
const ENTRY = requireRole("RBP", "RSA"); // the shared Driver Payments module
router.get("/projects", ENTRY, wrap(async (req, res) => {
  ok(res, "Eligible projects fetched", await listEligibleProjects({ q: q(req.query.q), projectType: q(req.query.projectType), page: n(req.query.page), limit: n(req.query.limit), replacedDrivers: req.query.kind === "final" || req.query.historical === "true", forFinal: req.query.kind === "final", historical: req.query.historical === "true" }));
}));
// Bills / proofs of daily payments: images or PDF, kept small on purpose (they stay in the bucket).
router.post("/attachments", ENTRY, receiveFile, wrap(async (req, res) => {
  if (req.file && req.file.size > MAX_PROOF_BYTES) throw new AppError("File is too large (maximum 2 MB)", 413);
  ok(res, "File uploaded successfully", await storeUpload(req.file, "payment-proofs"), 201);
}));
// On Road Vehicles tab (RBP + RSA): delivered vehicles still on road; daily payments open the existing entry form below.
router.get("/on-road", ENTRY, wrap(async (req, res) => {
  ok(res, "On road vehicles fetched", await listOnRoadVehicles({ q: q(req.query.q), projectType: q(req.query.projectType), project: q(req.query.project), vehicleNo: q(req.query.vehicleNo), driver: q(req.query.driver), location: q(req.query.location), from: q(req.query.from), to: q(req.query.to), ended: req.query.ended === "true" }));
}));
router.get("/on-road/export", ENTRY, wrap(async (req, res) => {
  sendFile(res, await onRoadWorkbook({ q: q(req.query.q), projectType: q(req.query.projectType), project: q(req.query.project), vehicleNo: q(req.query.vehicleNo), driver: q(req.query.driver), location: q(req.query.location), from: q(req.query.from), to: q(req.query.to), ended: req.query.ended === "true" }));
}));
router.get("/projects/:tvId", ENTRY, wrap(async (req, res) => void ok(res, "Project fetched", await settlementContext(String(req.params.tvId), q(req.query.driver)))));
// Previous Data (historical suspense): RBP and RSA read; only RSA writes.
const RSA_ONLY = requireRole("RSA");
const tv = (req: Request) => String(req.params.tvId);
const entry = (req: Request) => String(req.params.entryId);
router.get("/projects/:tvId/previous-data", ENTRY, wrap(async (req, res) => void ok(res, "Previous data fetched", await listHistorical(tv(req), req.user!.role))));
router.post("/projects/:tvId/previous-data", RSA_ONLY, wrap(async (req, res) => {
  const r = await createHistorical(tv(req), req.body ?? {}, req.user!.username, req.user!.role, req.body?.submit ? businessAt(req.body, "Submission") : undefined);
  ok(res, r.replay ? "This entry was already saved" : "Previous data saved", r, r.replay ? 200 : 201);
}));
router.put("/projects/:tvId/previous-data/:entryId", RSA_ONLY, wrap(async (req, res) => void ok(res, "Draft updated", await updateDraft(tv(req), entry(req), req.body ?? {}, req.user!.username, req.user!.role))));
router.delete("/projects/:tvId/previous-data/:entryId", RSA_ONLY, wrap(async (req, res) => void ok(res, "Draft deleted", await deleteDraft(tv(req), entry(req), req.user!.role))));
router.post("/projects/:tvId/previous-data/:entryId/submit", RSA_ONLY, wrap(async (req, res) => void ok(res, "Previous data submitted", await submitDraft(tv(req), entry(req), req.user!.username, req.user!.role, businessAt(req.body, "Submission")))));
router.post("/projects/:tvId/previous-data/:entryId/corrections", RSA_ONLY, wrap(async (req, res) => void ok(res, "Correction saved", await correctEntry(tv(req), entry(req), req.body ?? {}, req.user!.username, req.user!.role, businessAt(req.body, "Correction")), 201)));
// Suspense carry forward of a historical project: RBP and RSA read; only RSA marks and cancels.
router.get("/projects/:tvId/carry-forward", ENTRY, wrap(async (req, res) => void ok(res, "Carry forward fetched", await carryForwardsOf(tv(req)))));
router.post("/projects/:tvId/carry-forward", RSA_ONLY, wrap(async (req, res) => void ok(res, "Suspense marked for carry forward", await markCarryForward(tv(req), req.user!.username, req.user!.role), 201)));
router.post("/carry-forward/:id/cancel", RSA_ONLY, wrap(async (req, res) => void ok(res, "Carry forward cancelled", await cancelCarryForward(String(req.params.id), req.body?.reason, req.user!.username, req.user!.role))));
router.get("/projects/:tvId/budget", ENTRY, wrap(async (req, res) => void ok(res, "Budget fetched", await viewBudget(String(req.params.tvId)))));
router.get("/projects/:tvId/driver", ENTRY, wrap(async (req, res) => void ok(res, "Driver fetched", await viewDriver(String(req.params.tvId), q(req.query.driver)))));
router.get("/projects/:tvId/payments-pdf", ENTRY, wrap(async (req, res) => {
  const r = await paymentDetailsPdf(String(req.params.tvId), q(req.query.driver));
  res.setHeader("Content-Type", "application/pdf");
  res.setHeader("Content-Disposition", `attachment; filename="${r.name}"`);
  res.setHeader("Cache-Control", "no-store");
  res.end(r.buffer);
}));
router.get("/projects/:tvId/suspense-records-:kind", ENTRY, wrap(async (req, res) => {
  const kind = String(req.params.kind);
  if (kind !== "pdf" && kind !== "excel") throw new AppError("Not found", 404);
  sendFile(res, await projectSuspenseExport(String(req.params.tvId), kind, q(req.query.driver)));
}));
router.get("/projects/:tvId/advance-eligibility", ENTRY, wrap(async (req, res) => {
  ok(res, "Advance eligibility calculated", await checkAdvanceEligibility(String(req.params.tvId), req.query.workingDays, q(req.query.driver)));
}));
for (const [path, category] of [["daily", "DAILY"], ["final", "FINAL"]] as const)
  router.post(`/projects/:tvId/${path}`, ENTRY, wrap(async (req, res) => {
    const r = await submitSettlement(category, String(req.params.tvId), req.body ?? {}, req.user!.username, req.user!.role as "RBP" | "RSA", undefined, businessAt(req.body, "Submission"));
    ok(res, r.replay ? "Payment was already submitted" : "Payment submitted for approval", r.payment, r.replay ? 200 : 201);
  }));

// ---- common approval queue (each role sees it; actions are checked per category)
router.get("/", ALL, sharedPayments, wrap(async (req, res) => {
  ok(res, "Payments fetched", await listSettlements({
    scope: q(req.query.scope), category: q(req.query.category), status: q(req.query.status), q: q(req.query.q), from: q(req.query.from), to: q(req.query.to), projectType: q(req.query.projectType),
    page: n(req.query.page), limit: n(req.query.limit), sort: q(req.query.sort), dir: q(req.query.dir), approvedOn: q(req.query.approvedOn),
  }, req.user!.role));
}));

// ---- RSA: Bulk Entry (the single completion below, once per payment)
router.post("/complete-bulk", requireRole("RSA"), sharedPayments, wrap(async (req, res) => {
  ok(res, "Bulk entry processed", await completeBulk(req.body, req.user!.username));
}));

// ---- RSA: accounts export (all approved) and the export of whatever the table is filtered to
router.get("/export/approved", requireRole("RSA"), sharedPayments, wrap(async (req, res) => {
  const rows = await approvedForExport(req.user!.username);
  if (!rows.length) throw new AppError("There are no approved payments to export", 404);
  xlsx(res, "approved-payments", await accountsExport(rows));
}));
router.get("/export/filtered", requireRole("RSA"), sharedPayments, wrap(async (req, res) => {
  const rows = await paymentsForExport({ projectType: q(req.query.projectType), category: q(req.query.category), status: q(req.query.status), q: q(req.query.q), from: q(req.query.from), to: q(req.query.to) }, req.user!.username);
  if (!rows.length) throw new AppError("There are no payments matching the current filters", 404);
  xlsx(res, "filtered-payments", await accountsExport(rows, "Payments"));
}));

// ---- RSO reports: JSON for the screens, Excel per report
const REPORTS: Record<string, (rq: ReturnType<typeof reportQ>) => Promise<unknown[]>> = {
  "approved-payments": (rq) => approvedPaymentRows(rq), "vehicle-mis": vehicleMisRows, "driver-list": driverListRows, "driver-salary": driverSalaryRows,
};
/** The payment reports cover both workspaces; the vehicle and driver lists show projects of the signed-in one only. */
const PAYMENT_REPORTS = ["approved-payments", "driver-salary"];
const reportScope = (req: Request, res: Response, next: NextFunction) => (PAYMENT_REPORTS.includes(String(req.params.kind)) ? sharedPayments(req, res, next) : next());
router.get("/reports/:kind", requireRole("RSO", "RBP"), reportScope, wrap(async (req, res) => {
  const fn = REPORTS[String(req.params.kind)];
  if (!fn) throw new AppError("Unknown report", 404);
  ok(res, "Report fetched", await fn(reportQ(req)));
}));
router.get("/reports/:kind/export", requireRole("RSO", "RBP"), reportScope, wrap(async (req, res) => {
  const r = await reportWorkbook(String(req.params.kind), reportQ(req));
  xlsx(res, r.name, r.buffer);
}));

// ---- one payment
router.get("/:id", ALL, wrap(async (req, res) => {
  const payment = await getSettlement(String(req.params.id)); // one shared record: every role that may open it sees the same details and history
  if (req.user!.role === "RSOM" && payment.category !== "DAILY") throw new AppError("RSOM can view daily vehicle payments only", 403);
  ok(res, "Payment fetched", payment);
}));
router.get("/:id/salary-pdf", requireRole("RSO", "RSA", "RBP"), wrap(async (req, res) => {
  const r = await driverSalaryPdf(String(req.params.id));
  res.setHeader("Content-Type", "application/pdf");
  res.setHeader("Content-Disposition", `attachment; filename="${r.name}"`);
  res.setHeader("Cache-Control", "no-store");
  res.end(r.buffer);
}));
router.get("/:id/detail-export", requireRole("RSO", "RSA"), wrap(async (req, res) => {
  const r = await settlementDetailWorkbook(String(req.params.id));
  xlsx(res, r.name, r.buffer);
}));
router.get("/:id/suspense", requireRole("RSO", "RSA"), wrap(async (req, res) => {
  ok(res, "Suspense records fetched", await settlementSuspense(String(req.params.id)));
}));
router.get("/:id/suspense-pdf", requireRole("RSO", "RSA"), wrap(async (req, res) => {
  const r = await settlementSuspensePdf(String(req.params.id));
  res.setHeader("Content-Type", "application/pdf");
  res.setHeader("Content-Disposition", `attachment; filename="${r.name}"`);
  res.setHeader("Cache-Control", "no-store");
  res.end(r.buffer);
}));
router.get("/:id/suspense-excel", requireRole("RSO", "RSA"), wrap(async (req, res) => {
  const r = await settlementSuspenseExcel(String(req.params.id));
  res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
  res.setHeader("Content-Disposition", `attachment; filename="${r.name}"`);
  res.setHeader("Cache-Control", "no-store");
  res.end(r.buffer);
}));
router.get("/:id/suspense-records-:kind", requireRole("RSO", "RSA"), wrap(async (req, res) => {
  const kind = String(req.params.kind);
  if (kind !== "pdf" && kind !== "excel") throw new AppError("Not found", 404);
  sendFile(res, await settlementSuspenseExport(String(req.params.id), kind));
}));
router.get("/:id/edit-context", ENTRY, wrap(async (req, res) => {
  ok(res, "Settlement fetched for editing", await editContext(String(req.params.id), req.user!));
}));
router.post("/:id/edit", ENTRY, wrap(async (req, res) => {
  ok(res, "Settlement updated", await editSettlement(String(req.params.id), req.body ?? {}, req.user!, businessAt(req.body, "Edit")));
}));
router.post("/:id/resubmit", ENTRY, wrap(async (req, res) => {
  ok(res, "Payment resubmitted for approval", await resubmitSettlement(String(req.params.id), req.body ?? {}, req.user!.username, req.body?.comment, req.user!.role as "RBP" | "RSA", undefined, businessAt(req.body, "Resubmission")));
}));
router.post("/:id/approve", requireRole("RSOM", "RSO"), wrap(async (req, res) => {
  ok(res, "Payment approved", await reviewSettlement(String(req.params.id), "APPROVE", req.user!, { comment: req.body?.comment, version: req.body?.version }, undefined, businessAt(req.body, "Approval")));
}));
router.post("/:id/reject", requireRole("RSOM", "RSO"), wrap(async (req, res) => {
  ok(res, "Payment rejected", await reviewSettlement(String(req.params.id), "REJECT", req.user!, { reason: req.body?.reason, version: req.body?.version }, undefined, businessAt(req.body, "Rejection")));
}));
router.post("/:id/reference", RSA_ONLY, wrap(async (req, res) => void ok(res, "Reference added", await addPaymentReference(String(req.params.id), req.body ?? {}, req.user!))));
router.post("/:id/complete", requireRole("RSA"), wrap(async (req, res) => {
  ok(res, "Payment marked completed", await completeSettlement(String(req.params.id), req.body ?? {}, req.user!.username));
}));

export default router;
