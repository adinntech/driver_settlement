/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * DATA ENTRY MODE user for the HTTP workflow tests: the mode stays on and this types the business dates a form now requires
 * (the current IST moment) into write requests that leave them out. Dates a test sends itself are never replaced.
 */
const now = () => {
  const ist = new Date(Date.now() + 5.5 * 3600_000).toISOString();
  return { date: ist.slice(0, 10), time: ist.slice(11, 16) };
};
const fill = (o: any, date: string, time?: string) => {
  const n = now();
  if (o[date] === undefined && (!time || o[time] === undefined)) {
    o[date] = n.date;
    if (time) o[time] = n.time;
  }
};

export function typeDates(path: string, body: any): any {
  if (!body || typeof body !== "object" || Array.isArray(body)) return body;
  const b = structuredClone(body);
  fill(b, "eventDate", "eventTime");
  if (/\/vehicle-allotments(\?|$)/.test(path)) fill(b, "allottedDate", "allottedTime");
  if (/\/api\/drivers$/.test(path) && b.driverName && !b.availability) b.availability = { status: "AVAILABLE" };
  const a = b.availability;
  if (a?.status === "AVAILABLE") fill(a, "availableFromDate", "availableFromTime");
  if (a?.issue) fill(a.issue, "reportedDate", "reportedTime");
  if (a?.notAvailable) fill(a.notAvailable, "fromDate");
  if (Array.isArray(b.dieselEntries)) b.dieselEntries.forEach((x: any) => x && fill(x, "date"));
  return b;
}

const real = globalThis.fetch;
globalThis.fetch = (async (input: any, init?: RequestInit) => {
  if (!init || !["POST", "PUT", "PATCH"].includes(String(init.method)) || typeof init.body !== "string") return real(input, init);
  let parsed: unknown;
  try { parsed = JSON.parse(init.body); } catch { return real(input, init); }
  return real(input, { ...init, body: JSON.stringify(typeDates(String(input), parsed)) });
}) as typeof fetch;
