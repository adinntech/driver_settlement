import mongoose, { Schema } from "mongoose";
import { hideDeleted } from "./DeletedProject.js";

export const EXTENSION_TYPES = ["CAMPAIGN_EXTENDED", "VEHICLE_DELAY"] as const;
export type ExtensionType = (typeof EXTENSION_TYPES)[number];
/** DELAY_PENDING (RSOM decides the delay) -> BUDGET_REQUIRED (RBP adds the extra amount) -> BUDGET_PENDING (RSOM) -> APPROVED. */
export const EXTENSION_STATUSES = ["DELAY_PENDING", "DELAY_REJECTED", "BUDGET_REQUIRED", "BUDGET_PENDING", "BUDGET_REJECTED", "APPROVED", "CANCELLED"] as const;

/** One request to move the end date of one project vehicle. The new date applies only once RSOM approves the budget raised for it. */
const schema = new Schema(
  {
    type: { type: String, enum: EXTENSION_TYPES, required: true },
    status: { type: String, enum: EXTENSION_STATUSES, required: true },
    open: Boolean, // set while undecided; absent afterwards (unique index below)
    project: { type: Schema.Types.ObjectId, ref: "TrackingProject", required: true },
    trackingVehicle: { type: Schema.Types.ObjectId, ref: "TrackingVehicle", required: true },
    allotment: { type: Schema.Types.ObjectId, ref: "VehicleAllotment", required: true },
    // snapshot for lists
    projectType: { type: String, required: true },
    trackupNumber: String,
    pifNumber: String,
    clientName: String,
    vehicleNo: String,
    driverName: String,
    fromDate: { type: String, required: true }, // the end date when it was requested (YYYY-MM-DD)
    toDate: { type: String, required: true }, // the new end date
    // Campaign Extend
    billing: { type: String, enum: ["BILLABLE", "FOC"] },
    bd: { type: new Schema({ id: Schema.Types.ObjectId, name: String, employeeCode: String, email: String }, { _id: false }) },
    proof: Schema.Types.Mixed,
    // Vehicle Delay
    reason: String,
    attachments: { type: [Schema.Types.Mixed], default: [] },
    delayDecision: { type: String, enum: ["PENDING", "APPROVED", "REJECTED"] },
    delayRemarks: String,
    delayReviewedBy: String,
    delayReviewedAt: Date,
    budgetVersion: Number,
    requestedBy: { type: String, required: true },
    closedBy: String,
    closedAt: Date,
  },
  { timestamps: true },
);
schema.index({ trackingVehicle: 1 }, { unique: true, partialFilterExpression: { open: true } }); // one open request per project vehicle
schema.index({ type: 1, delayDecision: 1, createdAt: -1 });
hideDeleted(schema, "project");
export const CampaignExtension = mongoose.models.CampaignExtension ?? mongoose.model("CampaignExtension", schema);

/** Business development staff who can request an extension. Imported from the mail list (no employee codes there) or added by RBP. */
const bdSchema = new Schema(
  {
    name: { type: String, required: true },
    employeeCode: String,
    email: String,
    active: { type: Boolean, default: true },
    createdBy: { type: String, required: true },
  },
  { timestamps: true },
);
bdSchema.index({ employeeCode: 1 }, { unique: true, partialFilterExpression: { employeeCode: { $type: "string" } } });
bdSchema.index({ email: 1 }, { unique: true, partialFilterExpression: { email: { $type: "string" } } });
export const BdContact = mongoose.models.BdContact ?? mongoose.model("BdContact", bdSchema);
