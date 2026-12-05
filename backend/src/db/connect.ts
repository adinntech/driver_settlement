import mongoose from "mongoose";
import { config } from "../config/index.js";
import { migrateIndexes } from "./migrations.js";
import { renameVehicleTypes } from "./vehicleTypeNames.js";

export async function connectDB(): Promise<void> {
  await migrateIndexes(config.mongoUri);
  await mongoose.connect(config.mongoUri);
  console.log(`MongoDB connected: ${mongoose.connection.name}`);
  await renameVehicleTypes();
}
