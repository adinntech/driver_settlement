/* eslint-disable @typescript-eslint/no-explicit-any */
/** RSA gives every daily payment of the project vehicle its UTR / Payment Reference, which a Final Settlement requires. */
export async function addReferences(rsa: (method: string, url: string, body?: unknown) => Promise<{ status: number; body: any }>, tv: string) {
  const rows = (await rsa("GET", `/settlements/projects/${tv}`)).body.data.dailyReferences as { _id: string; reference: string | null }[];
  for (const r of rows.filter((x) => !x.reference)) {
    const res = await rsa("POST", `/settlements/${r._id}/reference`, { reference: `REF-${r._id}` });
    if (res.status !== 200) throw new Error(`reference not added: ${res.body.message}`);
  }
}
