/** "DR-" + the sequence number, at least 4 digits: 1 -> DR-0001, 12345 -> DR-12345. */
export const formatDriverNumber = (seq: number): string => `DR-${String(seq).padStart(4, "0")}`;

/** The sequence number of a Driver Number in the DR-0001 format, or null for anything else. */
export const driverNumberSeq = (n: unknown): number | null => {
  const m = typeof n === "string" ? /^DR-(\d+)$/.exec(n) : null;
  return m ? Number(m[1]) : null;
};

/** Store abstraction so the uniqueness logic is testable without a database. */
export interface DriverNumberStore<T> {
  /** The highest sequence number in use (0 when there is none). */
  highest(): Promise<number>;
  /** Saves the driver with this number. Must throw an error with code 11000 and keyPattern.driverNumber on a duplicate number. */
  insert(driverNumber: string): Promise<T>;
}

export const isDriverNumberClash = (e: unknown): boolean => {
  const err = e as { code?: number; keyPattern?: Record<string, unknown> };
  return err?.code === 11000 && !!err.keyPattern && "driverNumber" in err.keyPattern;
};

const MAX_ATTEMPTS = 60;

/**
 * Creates a driver with the next sequential Driver Number (highest in use + 1). The unique index is the final guard: when a
 * simultaneous request took the same number, the highest is read again and the next one tried. Nothing is random. Any other
 * error (e.g. a duplicate mobile number) is passed through untouched, so a failed request saves no driver and uses no number.
 */
export async function createWithDriverNumber<T>(store: DriverNumberStore<T>): Promise<T> {
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    try {
      return await store.insert(formatDriverNumber((await store.highest()) + 1));
    } catch (e) {
      if (!isDriverNumberClash(e)) throw e;
    }
  }
  throw new Error("Unable to assign a Driver Number: too many simultaneous driver creations, try again");
}
