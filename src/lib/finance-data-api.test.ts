import { describe, expect, it } from "vitest";
import { createFinanceDataHandlers, type FinanceDataRecord } from "./finance-data-api";

function createHarness(initial: Record<string, FinanceDataRecord> = {}) {
  const records = new Map<string, FinanceDataRecord>(Object.entries(initial));
  const calls: string[] = [];
  const handlers = createFinanceDataHandlers({
    getUser: async (request) => {
      const id = request.headers.get("x-test-user");
      return id ? { id } : null;
    },
    now: () => new Date("2026-12-08T10:00:00.000Z"),
    store: {
      get: async (userId) => {
        calls.push(`get:${userId}`);
        return records.get(userId) ?? null;
      },
      insertIfAbsent: async (userId, data, updatedAt) => {
        calls.push(`insert:${userId}`);
        if (records.has(userId)) return null;
        records.set(userId, { data, updatedAt });
        return updatedAt;
      },
      updateIfRevision: async (userId, expectedRevision, data, updatedAt) => {
        calls.push(`update:${userId}`);
        const current = records.get(userId);
        if (!current || current.updatedAt.getTime() !== expectedRevision.getTime()) return null;
        records.set(userId, { data, updatedAt });
        return updatedAt;
      },
    },
  });

  return { handlers, records, calls };
}

function request(
  method: "GET" | "PUT",
  userId?: string,
  body?: unknown,
): Request {
  return new Request("https://morelifeos.test/api/finance-data", {
    method,
    headers: {
      ...(userId ? { "x-test-user": userId } : {}),
      ...(method === "PUT" ? { "content-type": "application/json" } : {}),
    },
    ...(method === "PUT" ? { body: typeof body === "string" ? body : JSON.stringify(body) } : {}),
  });
}

describe("finance data API", () => {
  it("rejects unauthenticated reads and writes without touching the store", async () => {
    const { handlers, calls } = createHarness();

    const read = await handlers.GET(request("GET"));
    const write = await handlers.PUT(request("PUT", undefined, { data: {}, expectedRevision: null }));

    expect(read.status).toBe(401);
    expect(write.status).toBe(401);
    expect(calls).toEqual([]);
  });

  it("returns only the authenticated user's snapshot and marks it non-cacheable", async () => {
    const { handlers, calls } = createHarness({
      alice: { data: { profile: { currency: "KSh" } }, updatedAt: new Date("2026-12-01T00:00:00.000Z") },
      bob: { data: { profile: { currency: "USD" } }, updatedAt: new Date("2026-12-02T00:00:00.000Z") },
    });

    const response = await handlers.GET(request("GET", "alice"));
    const payload = await response.json();

    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(payload.data.profile.currency).toBe("KSh");
    expect(payload.data.profile.currency).not.toBe("USD");
    expect(calls).toEqual(["get:alice"]);
  });

  it("prunes imported calendar backlog before sending the account snapshot to the browser", async () => {
    const revision = new Date("2026-12-08T09:00:00.000Z");
    const snapshot = {
      profile: { currency: "KSh" },
      personalOS: {
        calendar: { timezone: "Africa/Nairobi" },
        tasks: [
          { id: "calendar-yesterday", source: "google_calendar", dueDate: "2026-12-07" },
          { id: "calendar-today", source: "google_calendar", dueDate: "2026-12-08" },
          { id: "calendar-future", source: "google_calendar", dueDate: "2026-12-09" },
          { id: "personal-task", source: "manual", dueDate: "2026-12-07" },
        ],
      },
    };
    const { handlers, records, calls } = createHarness({
      alice: { data: snapshot, updatedAt: revision },
    });

    const response = await handlers.GET(request("GET", "alice"));
    const payload = await response.json();
    const saved = records.get("alice")?.data as typeof snapshot;

    expect(response.status).toBe(200);
    expect(payload.data.personalOS.tasks.map((task: { id: string }) => task.id))
      .toEqual(["calendar-today", "personal-task"]);
    expect(saved.personalOS.tasks.map((task) => task.id))
      .toEqual(["calendar-today", "personal-task"]);
    expect(payload.revision).not.toBe(revision.toISOString());
    expect(calls).toEqual(["get:alice", "update:alice"]);
  });

  it("returns an empty cloud state for a user with no saved record", async () => {
    const { handlers } = createHarness();

    const response = await handlers.GET(request("GET", "new-user"));

    expect(await response.json()).toEqual({ data: null, revision: null });
  });

  it("creates a first snapshot and rejects a duplicate first-write race", async () => {
    const { handlers, records } = createHarness();
    const snapshot = { accounts: [{ id: "cash", balance: 2500 }], personalOS: { tasks: [] } };

    const first = await handlers.PUT(request("PUT", "alice", { data: snapshot, expectedRevision: null }));
    const duplicate = await handlers.PUT(request("PUT", "alice", { data: { accounts: [] }, expectedRevision: null }));

    expect(first.status).toBe(200);
    expect((await first.json()).ok).toBe(true);
    expect(duplicate.status).toBe(409);
    expect(records.get("alice")?.data).toEqual(snapshot);
  });

  it("updates only the matching revision and advances the revision monotonically", async () => {
    const initialRevision = new Date("2026-12-08T09:59:59.000Z");
    const { handlers, records } = createHarness({
      alice: { data: { version: 1 }, updatedAt: initialRevision },
    });

    const response = await handlers.PUT(
      request("PUT", "alice", {
        data: { version: 2 },
        expectedRevision: initialRevision.toISOString(),
      }),
    );
    const payload = await response.json();

    expect(response.status).toBe(200);
    expect(payload.ok).toBe(true);
    expect(payload.revision).toBe("2026-12-08T10:00:00.000Z");
    expect(records.get("alice")?.data).toEqual({ version: 2 });
  });

  it("rejects stale revisions without overwriting newer data", async () => {
    const currentRevision = new Date("2026-12-08T10:00:00.000Z");
    const { handlers, records } = createHarness({
      alice: { data: { version: 3 }, updatedAt: currentRevision },
    });

    const response = await handlers.PUT(
      request("PUT", "alice", {
        data: { version: 2 },
        expectedRevision: "2026-12-08T09:00:00.000Z",
      }),
    );

    expect(response.status).toBe(409);
    expect(records.get("alice")?.data).toEqual({ version: 3 });
  });

  it("validates JSON, required fields, and revision timestamps", async () => {
    const { handlers } = createHarness();

    const malformed = await handlers.PUT(request("PUT", "alice", "{"));
    const missingRevision = await handlers.PUT(request("PUT", "alice", { data: {} }));
    const invalidRevision = await handlers.PUT(
      request("PUT", "alice", { data: {}, expectedRevision: "not-a-date" }),
    );

    expect(malformed.status).toBe(400);
    expect(missingRevision.status).toBe(400);
    expect(invalidRevision.status).toBe(400);
  });

  it("keeps writes scoped to the authenticated user even when another user's revision is supplied", async () => {
    const aliceRevision = new Date("2026-12-08T09:00:00.000Z");
    const bobRevision = new Date("2026-12-08T09:30:00.000Z");
    const { handlers, records, calls } = createHarness({
      alice: { data: { owner: "alice" }, updatedAt: aliceRevision },
      bob: { data: { owner: "bob" }, updatedAt: bobRevision },
    });

    const response = await handlers.PUT(
      request("PUT", "alice", {
        data: { owner: "attempted-cross-user-write" },
        expectedRevision: bobRevision.toISOString(),
      }),
    );

    expect(response.status).toBe(409);
    expect(records.get("alice")?.data).toEqual({ owner: "alice" });
    expect(records.get("bob")?.data).toEqual({ owner: "bob" });
    expect(calls).toEqual(["update:alice"]);
  });
});
