/* eslint-disable @typescript-eslint/no-explicit-any */
import { AsyncLocalStorage } from "node:async_hooks";
import { Server } from "node:http";
import mongoose from "mongoose";
import jwt from "jsonwebtoken";

/**
 * Suites written before the workspaces cover both verticals with one login. A real user signs in to the workspace of the project they
 * work on; authFor() does the same for a request that names a project (or `projectType`): it is sent with a token of that workspace.
 * A request that names none, or projects of both (mixed lists, bulk calls), is read without a workspace, so those suites keep checking
 * search, paging and totals over all their data. This switch exists only here, in the test process, never in the application. The
 * isolation itself is tested in workspace.test.ts and vertical.test.ts, which use plain logins only.
 */
const ALL = "x-test-all-workspaces";
const unscoped = new AsyncLocalStorage<boolean>();
const emit = Server.prototype.emit;
Server.prototype.emit = function (this: Server, event: string, ...args: any[]) {
  return event === "request" && args[0].headers[ALL] ? unscoped.run(true, () => emit.call(this, event, ...args)) : emit.call(this, event, ...args);
} as typeof emit;
const getStore = AsyncLocalStorage.prototype.getStore;
AsyncLocalStorage.prototype.getStore = function (this: AsyncLocalStorage<unknown>) {
  const value = getStore.call(this);
  return (value === "ROADSHOW" || value === "SIGNAGE") && getStore.call(unscoped) ? undefined : value;
};

type Vertical = "ROADSHOW" | "SIGNAGE";
const SHARED = ["vehicles", "drivers", "users"];
const known = new Map<string, Vertical>();
/** For a test that changes the type of a project. */
export const forgetTypes = () => known.clear();

async function typeOfId(id: string, depth = 0): Promise<Vertical | null> {
  const hit = known.get(id);
  if (hit) return hit;
  if (depth > 3) return null;
  const db = mongoose.connection.db!;
  const _id = new mongoose.Types.ObjectId(id);
  const names = (await db.listCollections({}, { nameOnly: true }).toArray()).map((c) => c.name).filter((n) => !SHARED.includes(n));
  const doc = (await Promise.all(names.map((n) => db.collection(n).findOne({ _id })))).find(Boolean);
  if (!doc) return null;
  const link = doc.project ?? doc.trackingProject ?? doc.trackingVehicle ?? doc.allotment;
  const type = (typeof doc.projectType === "string" ? doc.projectType : link instanceof mongoose.Types.ObjectId ? await typeOfId(String(link), depth + 1) : null) as Vertical | null;
  if (type) known.set(id, type);
  return type;
}

async function typesOf(text: string): Promise<Set<Vertical>> {
  const named = /projectType"?[=:]\s*"?(ROADSHOW|SIGNAGE)/.exec(text);
  if (named) return new Set([named[1] as Vertical]);
  const types = await Promise.all([...text.matchAll(/\b[0-9a-f]{24}\b/g)].map(([id]) => typeOfId(id)));
  for (const [pifNumber] of text.matchAll(/PIF-\d{5}\b/g)) {
    const v = await mongoose.connection.db!.collection("trackingvehicles").findOne({ pifNumber });
    if (v) types.push(await typeOfId(String(v._id)));
  }
  return new Set(types.filter((t): t is Vertical => !!t));
}

export async function authFor(token: string, url: string, body?: unknown): Promise<Record<string, string>> {
  const p = jwt.decode(token) as (jwt.JwtPayload & { workspace?: Vertical }) | null;
  if (!p?.workspace) return { Authorization: `Bearer ${token}` };
  let types = await typesOf(url);
  if (!types.size && body !== undefined) types = await typesOf(JSON.stringify(body));
  if (types.size !== 1) return { Authorization: `Bearer ${token}`, [ALL]: "1" };
  const { config } = await import("../src/config/index.js");
  return { Authorization: `Bearer ${jwt.sign({ ...p, workspace: [...types][0] }, config.jwtSecret)}` };
}
