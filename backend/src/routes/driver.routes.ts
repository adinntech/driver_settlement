import { Router } from "express";
import { create, history, list, one, update } from "../controllers/driver.controller.js";
import { list as listAdvances, one as oneAdvance, submit as submitAdvance } from "../controllers/advance.controller.js";
import { importHandlers } from "../controllers/import.controller.js";
import { receiveFile } from "../controllers/vehicle.controller.js";
import { authenticate, requireRole } from "../middleware/auth.js";

// Driver Management: RBP onboards, views and edits a driver; the bank details of a saved driver are edited by RSA only. (Licence attachments use the existing POST /api/vehicles/attachments upload.)
const router = Router();
router.use(authenticate);
const RBP = requireRole("RBP");
router.get("/", RBP, list);
// Excel bulk import: template, row-wise validation preview, import (before "/:id")
const driverImport = importHandlers("drivers");
router.get("/import/template", RBP, driverImport.template);
router.post("/import/preview", RBP, receiveFile, driverImport.preview);
router.post("/import", RBP, receiveFile, driverImport.run);
router.post("/", RBP, create);
router.get("/:id/history", RBP, history);
router.get("/:id/advances", RBP, listAdvances);
router.post("/:id/advances", RBP, submitAdvance);
router.get("/:id/advances/:advanceId", RBP, oneAdvance);
router.get("/:id", RBP, one);
router.put("/:id", requireRole("RBP", "RSA"), update);

export default router;
