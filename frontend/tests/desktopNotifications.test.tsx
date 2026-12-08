import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { AppNotification } from "../src/types/domain";
import {
  NOTIFICATION_RETENTION_MS, desktopState, enableDesktop, pickForDesktop, primeDesktop, showDesktop, withinRetention, type NotificationApi,
} from "../src/utils/desktopNotifications";

const now = Date.parse("2026-12-08T12:00:00Z");
const n = (id: string, ageMs: number, read = false) =>
  ({ _id: id, title: `T ${id}`, message: `M ${id}`, link: `/x/${id}`, read, createdAt: new Date(now - ageMs).toISOString() }) as unknown as AppNotification;

/** A fake browser Notification API recording what was shown. */
function fakeApi(permission: NotificationPermission, answer: NotificationPermission = permission) {
  const shown: { title: string; options?: NotificationOptions }[] = [];
  let asked = 0;
  const Api = function (this: { onclick: unknown; close(): void }, title: string, options?: NotificationOptions) {
    shown.push({ title, options });
    this.onclick = null;
    this.close = () => {};
  } as unknown as NotificationApi;
  Object.assign(Api, { permission, requestPermission: async () => { asked++; (Api as { permission: string }).permission = answer; return answer; } });
  return { api: Api, shown, asked: () => asked };
}

test("retention: older than 5 days hidden, newer kept", () => {
  const items = [n("new", 1000), n("edge", NOTIFICATION_RETENTION_MS - 1000), n("old", NOTIFICATION_RETENTION_MS + 1000)];
  assert.deepEqual(withinRetention(items, now).map((x) => x._id), ["new", "edge"]);
});

test("desktop: unsupported browser never throws and shows nothing", async () => {
  assert.equal(desktopState(null), "unsupported");
  assert.equal(await enableDesktop(null), "unsupported");
  const shown = new Set<string>();
  assert.equal(showDesktop(null, [n("a", 0)], shown, () => {}), 0);
});

test("desktop: permission asked only on enable; granted shows each unread one once, tagged by id", async () => {
  const f = fakeApi("default", "granted");
  assert.equal(desktopState(f.api), "default");
  assert.equal(f.asked(), 0); // nothing asked until the user clicks
  assert.equal(await enableDesktop(f.api), "granted");
  assert.equal(f.asked(), 1);
  const shown = new Set<string>();
  primeDesktop([n("old", 5000)], shown); // the list present at start is never replayed
  const list = [n("old", 5000), n("new", 1000), n("read", 1000, true)];
  assert.equal(showDesktop(f.api, pickForDesktop(list, shown), shown, () => {}), 1);
  assert.deepEqual(f.shown.map((s) => [s.title, s.options?.tag]), [["T new", "new"]]);
  assert.equal(showDesktop(f.api, pickForDesktop(list, shown), shown, () => {}), 0); // next poll: no duplicate
});

test("desktop: denied keeps the in-app list working and shows nothing; asking again is not repeated", async () => {
  const f = fakeApi("denied");
  assert.equal(await enableDesktop(f.api), "denied");
  assert.equal(f.asked(), 0);
  const shown = new Set<string>();
  assert.equal(showDesktop(f.api, pickForDesktop([n("a", 0)], shown), shown, () => {}), 0);
  assert.equal(f.shown.length, 0);
});

test("vehicle allotment screens no longer show Bill Number", () => {
  for (const f of ["src/app/rbp/vehicles/allotment/page.tsx", "src/app/rbp/vehicles/allotment-history/page.tsx", "src/components/AllotmentDetail.tsx", "src/components/AllotmentModals.tsx"]) {
    const src = readFileSync(new URL(`../${f}`, import.meta.url), "utf8");
    assert.ok(!/Bill No|Bill Number|billNumber/.test(src), f);
  }
});
