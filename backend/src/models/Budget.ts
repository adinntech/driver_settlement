import mongoose, { Schema } from "mongoose";
import { hideDeleted } from "./DeletedProject.js";

// Current state of a budget (one per vehicle). History lives in immutable BudgetVersion docs.
const budgetSchema = new Schema(
  {
    budgetNumber: { type: String, required: true, unique: true },
    vehicle: { type: Schema.Types.ObjectId, ref: "TrackingVehicle", required: true, unique: true },
    project: { type: Schema.Types.ObjectId, ref: "TrackingProject", required: true, index: true },
    data: { type: Schema.Types.Mixed, required: true },
    total: { type: Number, required: true },
    currentVersion: { type: Number, required: true },
    createdBy: { type: String, required: true },
    updatedBy: { type: String, required: true },
    // Approval workflow. Budgets saved before this feature have no status and are treated as DRAFT.
    approvalStatus: { type: String, enum: ["DRAFT", "PENDING", "APPROVED", "REJECTED"] },
    submittedVersion: Number,
    submittedBy: String,
    submittedAt: Date,
    preparedOn: Date, // business date & time of the latest saved version
    submittedOn: Date,
    reviewedOn: Date,
    resubmissionComment: String,
    /** The Campaign Extend / Vehicle Delay this version was raised for: { request, type, fromDate, toDate, billing }. */
    extension: Schema.Types.Mixed,
    approvedVersion: Number,
    rejectedVersion: Number,
    /** Rejected version RBP has already opened (drives the unviewed-rejections badge). */
    rejectionViewedVersion: Number,
    /** Set when RBP corrected a pending budget before RSOM reviewed it (allowed once, never after a rejection). */
    selfRevisedVersion: Number,
    reviewedBy: String,
    reviewedAt: Date,
    rejection: Schema.Types.Mixed, // { version, reason, fields: [{ field, comment }], rejectedBy, rejectedAt }
  },
  { timestamps: true },
);

const versionSchema = new Schema(
  {
    budget: { type: Schema.Types.ObjectId, ref: "Budget", required: true },
    version: { type: Number, required: true },
    data: { type: Schema.Types.Mixed, required: true },
    total: { type: Number, required: true },
    changes: { type: [Schema.Types.Mixed], default: [] },
    updatedBy: { type: String, required: true },
    /** Why RBP edited a rejected budget (only on versions saved while it was rejected). */
    revisionReason: String,
    preparedOn: Date,
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);
versionSchema.index({ budget: 1, version: 1 }, { unique: true });

// Versions are immutable: block updates and deletes at the model level.
for (const op of ["updateOne", "findOneAndUpdate", "updateMany", "deleteOne", "deleteMany", "findOneAndDelete"] as const)
  versionSchema.pre(op, function () {
    throw new Error("Budget versions are immutable");
  });

hideDeleted(budgetSchema, "project");
export const Budget = mongoose.models.Budget ?? mongoose.model("Budget", budgetSchema);
export const BudgetVersion =
  mongoose.models.BudgetVersion ?? mongoose.model("BudgetVersion", versionSchema);
