import { releaseDueVehicles } from "../services/availability.service.js";
import { releaseDueDrivers } from "../services/driverAvailability.service.js";
import { dataEntry } from "../config/dataEntry.js";
import { deleteExpiredNotifications } from "../services/notification.service.js";

/**
 * Runs inside the existing backend process (no extra container / port): every minute, and once immediately at start-up so
 * vehicles whose release moment passed while the server was down are released straight away. The release itself is atomic
 * and idempotent (see releaseDueVehicles), so overlapping or repeated runs are harmless.
 */
let running = false;

export async function runAvailabilityJob(now = new Date()): Promise<{ released: number; skipped: number } | null> {
  if (dataEntry.enabled) return null; // data entry mode: releases are typed in by hand
  if (running) return null; // never overlap two runs of this process
  running = true;
  try {
    let total = { released: 0, skipped: 0 };
    // keep going while full batches come back, so a big backlog after a long outage is cleared in one run
    for (let i = 0; i < 20; i++) {
      const r = await releaseDueVehicles(now, 500);
      total = { released: total.released + r.released, skipped: total.skipped + r.skipped };
      if (r.released + r.skipped < 500) break;
    }
    if (total.released) console.log(`[availability] ${total.released} vehicle(s) marked Available after their scheduled release time`);
    return total;
  } catch (e) {
    console.error("[availability] scheduled release failed:", e);
    return null;
  } finally {
    running = false;
  }
}

/**
 * Drivers: same process and same timer as the vehicle job, but a separate, independent run (a failure in one never affects
 * the other). In Use drivers whose Project To Date has passed (IST) become Available Now; Not Available drivers are never released.
 */
let driversRunning = false;

export async function runDriverAvailabilityJob(now = new Date()): Promise<{ released: number; skipped: number } | null> {
  if (dataEntry.enabled) return null; // data entry mode: releases are typed in by hand
  if (driversRunning) return null;
  driversRunning = true;
  try {
    let total = { released: 0, skipped: 0 };
    for (let i = 0; i < 20; i++) {
      const r = await releaseDueDrivers(now, 500);
      total = { released: total.released + r.released, skipped: total.skipped + r.skipped };
      if (r.released + r.skipped < 500) break;
    }
    if (total.released) console.log(`[availability] ${total.released} driver(s) marked Available after their project to date passed`);
    return total;
  } catch (e) {
    console.error("[availability] scheduled driver release failed:", e);
    return null;
  } finally {
    driversRunning = false;
  }
}

/**
 * Notifications: deleted 5 days after they were created. Same process and timer, at most once an hour, independent of the
 * other runs. deleteMany is idempotent, so a second process or an overlapping run deletes nothing twice and loses nothing.
 */
let cleaning = false;
let lastCleanup = 0;
const CLEANUP_EVERY_MS = 60 * 60_000;

export async function runNotificationCleanup(now = new Date(), force = false): Promise<number | null> {
  if (cleaning || (!force && now.getTime() - lastCleanup < CLEANUP_EVERY_MS)) return null;
  cleaning = true;
  try {
    const n = await deleteExpiredNotifications(now);
    lastCleanup = now.getTime();
    if (n) console.log(`[notifications] ${n} notification(s) older than 5 days deleted`);
    return n;
  } catch (e) {
    console.error("[notifications] cleanup failed:", e);
    return null;
  } finally {
    cleaning = false;
  }
}

export function startAvailabilityScheduler(intervalMs = Number(process.env.AVAILABILITY_JOB_INTERVAL_MS) || 60_000): () => void {
  void runAvailabilityJob(); // catch-up after a restart
  void runDriverAvailabilityJob();
  void runNotificationCleanup();
  const timer = setInterval(() => {
    void runAvailabilityJob();
    void runDriverAvailabilityJob();
    void runNotificationCleanup();
  }, Math.max(intervalMs, 5_000));
  return () => clearInterval(timer);
}
