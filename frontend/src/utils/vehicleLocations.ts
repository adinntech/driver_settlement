import type { VehicleTypeQty } from "@/utils/vehicleTypes";

/** One vehicle-type name per vehicle, in the order the server creates the vehicles. */
export const vehicleNames = (types: VehicleTypeQty[]): string[] => types.flatMap((t) => Array<string>(t.quantity).fill(t.name));

/**
 * The reporting location of every vehicle: its own choice, else the request's default. A Roadshow vehicle can only report to one of
 * the request's reporting locations (`pool`); a choice that was removed from the list falls back to the default.
 */
export function effectiveLocations(count: number, overrides: (string | undefined)[], fallback: string, pool?: string[]): string[] {
  if (!Number.isInteger(count) || count < 1) return [];
  return Array.from({ length: count }, (_, i) => {
    const own = overrides[i]?.trim();
    return own && (!pool || pool.includes(own)) ? own : fallback.trim();
  });
}

/** Messages for vehicles without a reporting location (mirrors the server). */
export const vehicleLocationErrors = (locations: string[]): string[] => locations.flatMap((l, i) => (l.trim() ? [] : [`Vehicle ${i + 1}: reporting location is required`]));
