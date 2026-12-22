import mongoose, { Schema } from "mongoose";

export const HALT_STATUSES = ["HALTED", "RESUMED"] as const;
export type HaltStatus = (typeof HALT_STATUSES)[number];
export const RESUME_OPTIONS = ["SAME", "NEW"] as const;

const driverRef = new Schema({ driverId: String, driverNumber: String, driverName: String }, { _id: false });

/**
 * One row per Halt -> Resume cycle of a project vehicle's campaign. The allotment / driver / campaign dates are never rewritten by it:
 * salary days are worked out from these rows (see campaignHalt.core.ts), the audit trail is the append-only AllotmentEvent log
 * (CAMPAIGN_HALTED / DRIVER_RELEASED / CAMPAIGN_RESUMED), and the original driver is snapshotted here.
 * A project vehicle has at most one open (HALTED) row (partial unique index), and cycles are numbered per project vehicle.
 */
const haltSchema = new Schema(
  {
    reference: { type: String, required: true, unique: true }, // HALT-<PIF>-<cycle>: quoted on every salary adjustment
    cycle: { type: Number, required: true },
    trackingVehicle: { type: Schema.Types.ObjectId, ref: "TrackingVehicle", required: true },
    project: { type: Schema.Types.ObjectId, ref: "TrackingProject", required: true },
    allotment: { type: Schema.Types.ObjectId, ref: "VehicleAllotment", required: true },
    vehicleNo: String,
    trackupNumber: String,
    pifNumber: String,
    status: { type: String, enum: HALT_STATUSES, default: "HALTED", required: true },
    reason: { type: String, required: true },
    haltDate: { type: String, required: true }, // YYYY-MM-DD (IST): the first halted day
    expectedResumeDate: String,
    remarks: String,
    driver: { type: driverRef, default: null }, // the original driver at the moment of the halt (null: the vehicle had no driver)
    driverReleased: { type: Boolean, default: false },
    haltedBy: { type: String, required: true },
    // resume
    resumeDate: String, // YYYY-MM-DD (IST): the first working day again; the halted days are haltDate .. resumeDate - 1
    haltDays: Number, // calendar days halted (set on resume)
    resumeOption: { type: String, enum: [...RESUME_OPTIONS, null] },
    resumeDriver: { type: driverRef, default: null },
    salaryIncluded: Boolean, // same driver only: is the driver paid for the halted days (same per-day rate and Sunday rule as any working day)
    salaryReason: String,
    resumedBy: String,
    resumedAt: Date,
  },
  { timestamps: true },
);
haltSchema.index({ trackingVehicle: 1, cycle: 1 }, { unique: true });
haltSchema.index({ trackingVehicle: 1 }, { name: "open_halt_unique", unique: true, partialFilterExpression: { status: "HALTED" } });
haltSchema.index({ allotment: 1 });

export const CampaignHalt = mongoose.models.CampaignHalt ?? mongoose.model("CampaignHalt", haltSchema);
