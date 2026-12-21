import mongoose, { Schema } from "mongoose";
import { currentWorkspace } from "../utils/workspace.js";

/**
 * One row per project deletion by RSOP (append-only). Deleting is archiving: no project, budget, allotment or payment record is
 * changed or removed; the models using hideDeleted() leave out everything belonging to these project ids. One insert = atomic.
 */
const deletedSchema = new Schema(
  {
    projectIds: { type: [Schema.Types.ObjectId], required: true },
    projectType: { type: String, required: true },
    projectCode: String,
    clientName: { type: String, required: true },
    deletedById: { type: Schema.Types.ObjectId, ref: "User", required: true },
    deletedBy: { type: String, required: true },
    deletedAt: { type: Date, required: true },
    counts: { type: Schema.Types.Mixed, default: null }, // linked records at the time of deletion
  },
  { versionKey: false },
);
deletedSchema.index({ projectIds: 1 }, { unique: true }); // a request can be deleted only once
for (const op of ["updateOne", "findOneAndUpdate", "updateMany", "deleteOne", "deleteMany", "findOneAndDelete"] as const)
  deletedSchema.pre(op, function () {
    throw new Error("Deletion history is immutable");
  });

export const DeletedProject = mongoose.models.DeletedProject ?? mongoose.model("DeletedProject", deletedSchema);

interface Visibility { withDeleted?: boolean; allWorkspaces?: boolean }

/** Project ids left out of every read: deleted ones and, inside a request, those of the other workspace. */
export async function hiddenProjectIds(o: Visibility = {}): Promise<unknown[]> {
  const workspace = currentWorkspace();
  const [deleted, foreign] = await Promise.all([
    o.withDeleted ? [] : DeletedProject.distinct("projectIds"),
    // the raw collection: the model itself uses this filter
    o.allWorkspaces || !workspace ? [] : mongoose.connection.collection("trackingprojects").distinct("_id", { projectType: { $ne: workspace } }),
  ]);
  return [...deleted, ...foreign];
}

export const SHARED_PAYMENTS = { allWorkspaces: true } as const;

/**
 * Hides records of deleted projects and of the other workspace from reads and updates (`field` holds the project id). Uniqueness and
 * money checks that must still see them opt out with `.setOptions({ withDeleted: true })` / `{ allWorkspaces: true }`; the second one is
 * only for checks on shared vehicles, drivers and numbers, and what it finds is never returned to the user.
 * Payment records are common to both workspaces: their models pass SHARED_PAYMENTS, so only deleted projects are hidden.
 */
export function hideDeleted(schema: Schema, field: string, always: Visibility = {}) {
  const filter = async (o?: Visibility) => {
    const ids = await hiddenProjectIds({ ...o, ...always });
    return ids.length ? { [field]: { $nin: ids } } : null;
  };
  schema.pre(["find", "findOne", "countDocuments", "distinct", "findOneAndUpdate", "updateOne", "updateMany"], async function (this: mongoose.Query<unknown, unknown>) {
    const f = await filter(this.getOptions() as Visibility);
    if (f) this.and([f]);
  });
  schema.pre("aggregate", async function () {
    const f = await filter();
    if (f) this.pipeline().unshift({ $match: f });
  });
}
