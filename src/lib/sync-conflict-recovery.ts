type FinanceSyncResponse<T> = {
  data: T | null;
  revision: string | null;
};

type SaveWithConflictRecoveryOptions<T> = {
  snapshot: T;
  expectedRevision: string | null;
  fetcher?: typeof fetch;
  merge: (local: T, cloud: T) => T;
  normalize: (cloud: T) => T;
  onMerged?: (snapshot: T) => void;
};

/**
 * Saves a snapshot using optimistic concurrency. If another device has
 * already changed the cloud revision, fetch its latest state, merge both
 * copies, and retry exactly once against the fresh revision.
 */
export async function saveWithConflictRecovery<T>({
  snapshot: initialSnapshot,
  expectedRevision: initialRevision,
  fetcher = fetch,
  merge,
  normalize,
  onMerged,
}: SaveWithConflictRecoveryOptions<T>): Promise<{ snapshot: T; revision: string }> {
  let snapshot = initialSnapshot;
  let expectedRevision = initialRevision;

  let response = await fetcher("/api/finance-data", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ data: snapshot, expectedRevision }),
  });

  if (response.status === 409) {
    const latestResponse = await fetcher("/api/finance-data");
    if (!latestResponse.ok) {
      throw new Error(`GET /api/finance-data after conflict failed: ${latestResponse.status}`);
    }
    const latest = (await latestResponse.json()) as FinanceSyncResponse<T>;
    if (!latest.data || !latest.revision) {
      throw new Error("Cloud data changed, but the latest revision could not be reconciled.");
    }

    snapshot = merge(snapshot, normalize(latest.data));
    expectedRevision = latest.revision;
    onMerged?.(snapshot);

    response = await fetcher("/api/finance-data", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ data: snapshot, expectedRevision }),
    });
  }

  if (!response.ok) {
    if (response.status === 409) {
      throw new Error("Cloud data changed again during conflict recovery. Retry after the other device finishes syncing.");
    }
    throw new Error(`PUT /api/finance-data failed: ${response.status}`);
  }

  const saved = (await response.json()) as { revision: string };
  return { snapshot, revision: saved.revision };
}
