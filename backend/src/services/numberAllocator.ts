/** Store abstractions so the uniqueness logic is testable without a database. */
export interface PifStore {
  exists(pifNumber: string): Promise<boolean>;
  /** Must throw an error with code 11000 on a duplicate key (DB unique index). */
  insert(pifNumber: string): Promise<void>;
}
const isDuplicateKey = (e: unknown) => (e as { code?: number })?.code === 11000;
const MAX_ATTEMPTS = 80;
const exhausted = () => new Error("Unable to generate unique numbers; number space may be exhausted");

/** One unique PIF Number per vehicle: pre-check, with the DB unique index as the final guard under concurrency. */
export async function allocatePif(store: PifStore, gen: () => string | Promise<string>): Promise<string> {
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    const pif = await gen();
    if (await store.exists(pif)) continue;
    try {
      await store.insert(pif);
      return pif;
    } catch (e) {
      if (!isDuplicateKey(e)) throw e;
    }
  }
  throw exhausted();
}

/** A new Job Sheet (Trackup) Number from the sequence, skipping any a vehicle already carries. */
export async function freshTrackup(used: (trackupNumber: string) => Promise<boolean>, gen: () => string | Promise<string>): Promise<string> {
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    const candidate = await gen();
    if (!(await used(candidate))) return candidate;
  }
  throw exhausted();
}
