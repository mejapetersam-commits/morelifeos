import { describe, expect, it, vi } from "vitest";
import { saveWithConflictRecovery } from "./sync-conflict-recovery";

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("saveWithConflictRecovery", () => {
  it("saves normally without making an unnecessary cloud read", async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(
      jsonResponse(200, { revision: "rev-2" }),
    );

    const result = await saveWithConflictRecovery({
      snapshot: { local: true },
      expectedRevision: "rev-1",
      fetcher,
      merge: (local, cloud) => ({ ...cloud, ...local }),
      normalize: (cloud) => cloud,
    });

    expect(result).toEqual({ snapshot: { local: true }, revision: "rev-2" });
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(fetcher.mock.calls[0][1]?.method).toBe("PUT");
  });

  it("reads the latest cloud state, merges, and retries once with its revision", async () => {
    const fetcher = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse(409, {}))
      .mockResolvedValueOnce(jsonResponse(200, {
        data: { cloud: true },
        revision: "rev-2",
      }))
      .mockResolvedValueOnce(jsonResponse(200, { revision: "rev-3" }));
    const onMerged = vi.fn();

    const result = await saveWithConflictRecovery({
      snapshot: { local: true },
      expectedRevision: "rev-1",
      fetcher,
      merge: (local, cloud) => ({ ...cloud, ...local }),
      normalize: (cloud) => cloud,
      onMerged,
    });

    expect(result).toEqual({
      snapshot: { cloud: true, local: true },
      revision: "rev-3",
    });
    expect(onMerged).toHaveBeenCalledWith({ cloud: true, local: true });
    expect(fetcher).toHaveBeenCalledTimes(3);
    expect(fetcher.mock.calls[1][1]).toBeUndefined();
    expect(JSON.parse(String(fetcher.mock.calls[2][1]?.body))).toEqual({
      data: { cloud: true, local: true },
      expectedRevision: "rev-2",
    });
  });

  it("does not overwrite data if another device changes it again during the retry", async () => {
    const fetcher = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse(409, {}))
      .mockResolvedValueOnce(jsonResponse(200, {
        data: { cloud: true },
        revision: "rev-2",
      }))
      .mockResolvedValueOnce(jsonResponse(409, {}));

    await expect(saveWithConflictRecovery({
      snapshot: { local: true },
      expectedRevision: "rev-1",
      fetcher,
      merge: (local, cloud) => ({ ...cloud, ...local }),
      normalize: (cloud) => cloud,
    })).rejects.toThrow("Cloud data changed again during conflict recovery");
    expect(fetcher).toHaveBeenCalledTimes(3);
  });

  it("fails safely when the latest cloud revision cannot be read", async () => {
    const fetcher = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse(409, {}))
      .mockResolvedValueOnce(jsonResponse(502, {}));

    await expect(saveWithConflictRecovery({
      snapshot: { local: true },
      expectedRevision: "rev-1",
      fetcher,
      merge: (local, cloud) => ({ ...cloud, ...local }),
      normalize: (cloud) => cloud,
    })).rejects.toThrow("GET /api/finance-data after conflict failed: 502");
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it("fails safely when the latest cloud response has no data or revision", async () => {
    const fetcher = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse(409, {}))
      .mockResolvedValueOnce(jsonResponse(200, { data: null, revision: null }));

    await expect(saveWithConflictRecovery({
      snapshot: { local: true },
      expectedRevision: "rev-1",
      fetcher,
      merge: (local, cloud) => ({ ...cloud, ...local }),
      normalize: (cloud) => cloud,
    })).rejects.toThrow("latest revision could not be reconciled");
  });
});
