import mongoose, { Schema } from "mongoose";
import { hideDeleted } from "./DeletedProject.js";

const vehicleSchema = new Schema(
  {
    project: { type: Schema.Types.ObjectId, ref: "TrackingProject", required: true, index: true },
    vehicleIndex: { type: Number, required: true },
    trackupNumber: { type: String, required: true, index: true }, // shared by the vehicles of one type in one request (older records: wider or per vehicle)
    pifNumber: { type: String, required: true, unique: true },
    // requested vehicle type (absent on requests created before vehicle types existed)
    vehicleTypeCode: String,
    vehicleType: String,
    // where THIS vehicle reports (absent on requests created before vehicle-wise locations; read through utils/vehicleLocation.ts)
    reportingLocation: String,
    extendedTo: String, // YYYY-MM-DD: this vehicle's end date after an approved Campaign Extend / Vehicle Delay (read through utils/campaignEnd.ts)
    budgetStatus: { type: String, enum: ["PENDING", "CREATED"], default: "PENDING" },
  },
  { timestamps: true },
);

hideDeleted(vehicleSchema, "project");
export const TrackingVehicle =
  mongoose.models.TrackingVehicle ?? mongoose.model("TrackingVehicle", vehicleSchema);
