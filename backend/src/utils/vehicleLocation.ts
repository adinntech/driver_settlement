// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Obj = Record<string, any>;

const name = (x: unknown): string => (typeof x === "string" ? x : (x as Obj)?.location ?? (x as Obj)?.name ?? "").toString().trim();

/** The locations the project itself records (a Roadshow's reporting locations, a Signage request's single location). */
export function projectLocations(project: Obj | null | undefined): string[] {
  const d = project?.details ?? {};
  const list = project?.projectType === "ROADSHOW" ? (Array.isArray(d.reportingLocations) ? d.reportingLocations.map(name) : []) : [name(d.location)];
  return list.filter(Boolean);
}

/**
 * The reporting location of ONE tracking vehicle: the one saved on it. Older vehicles carry none; they get the project's location
 * only when the project has exactly one, so a vehicle is never shown a location that may belong to another vehicle.
 */
export function vehicleLocation(tv: Obj | null | undefined, project: Obj | null | undefined): string | null {
  const own = typeof tv?.reportingLocation === "string" ? tv.reportingLocation.trim() : "";
  if (own) return own;
  const all = projectLocations(project);
  return all.length === 1 ? all[0] : null;
}

/** Display text: the vehicle's own location, else (older records) the project's locations as they were always shown. */
export function vehicleLocationText(tv: Obj | null | undefined, project: Obj | null | undefined): string | null {
  return vehicleLocation(tv, project) ?? (projectLocations(project).join(", ") || null);
}
