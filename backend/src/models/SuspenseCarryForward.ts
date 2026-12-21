import mongoose, { Schema } from "mongoose";
import { hideDeleted, SHARED_PAYMENTS } from "./DeletedProject.js";

/**
 * RSA's "Carry Forward" of a historical project vehicle that will never get a Final Settlement. The amount and the advances
 * behind it are fixed when it is marked. It is only ever ACTIVE or CANCELLED (never removed): marking again adds a new record.
 * What has been recovered from it is not stored here: it is read from the Final Settlements that took it.
 */
const carryForwardSchema = new Schema(
  {
    project: { type: Schema.Types.ObjectId, ref: "TrackingProject", required: true },
    trackingVehicle: { type: Schema.Types.ObjectId, ref: "TrackingVehicle", required: true },
    allotment: { type: Schema.Types.ObjectId, ref: "VehicleAllotment", required: true },
    vehicle: { type: Schema.Types.ObjectId, ref: "Vehicle", required: true },
    driver: { type: Schema.Types.ObjectId, ref: "Driver", required: true },
    trackupNumber: String,
    pifNumber: String,
    vehicleNo: String,
    driverNumber: String,
    driverName: String,
    amount: { type: Number, required: true },
    advances: [{ _id: false, advance: String, amount: Number }],
    status: { type: String, enum: ["ACTIVE", "CANCELLED"], required: true, default: "ACTIVE" },
    markedBy: { type: String, required: true },
    markedAt: { type: Date, required: true },
    cancelledBy: String,
    cancelledAt: Date,
    cancelReason: String,
  },
  { timestamps: false },
);
carryForwardSchema.index({ trackingVehicle: 1, driver: 1 }, { name: "one_active_carry_forward", unique: true, partialFilterExpression: { status: "ACTIVE" } });
carryForwardSchema.index({ driver: 1, status: 1 });
hideDeleted(carryForwardSchema, "project", SHARED_PAYMENTS);

export const SuspenseCarryForward = mongoose.models.SuspenseCarryForward ?? mongoose.model("SuspenseCarryForward", carryForwardSchema);
