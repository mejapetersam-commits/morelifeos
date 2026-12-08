export interface FinanceDataRecord {
  data: unknown;
  updatedAt: Date;
}

export interface FinanceDataStore {
  get(userId: string): Promise<FinanceDataRecord | null>;
  insertIfAbsent(userId: string, data: unknown, updatedAt: Date): Promise<Date | null>;
  updateIfRevision(
    userId: string,
    expectedRevision: Date,
    data: unknown,
    updatedAt: Date,
  ): Promise<Date | null>;
}

export interface FinanceDataUser {
  id: string;
}

interface FinanceDataApiDependencies {
  getUser: (request: Request) => Promise<FinanceDataUser | null>;
  store: FinanceDataStore;
  now?: () => Date;
}

function json(body: unknown, status = 200): Response {
  return Response.json(body, {
    status,
    headers: { "Cache-Control": "private, no-store" },
  });
}

function text(body: string, status: number): Response {
  return new Response(body, {
    status,
    headers: { "Cache-Control": "private, no-store" },
  });
}

export function createFinanceDataHandlers({
  getUser,
  store,
  now = () => new Date(),
}: FinanceDataApiDependencies) {
  return {
    GET: async (request: Request): Promise<Response> => {
      const user = await getUser(request);
      if (!user) return text("Unauthorized", 401);

      const record = await store.get(user.id);
      return json({
        data: record?.data ?? null,
        revision: record?.updatedAt.toISOString() ?? null,
      });
    },

    PUT: async (request: Request): Promise<Response> => {
      const user = await getUser(request);
      if (!user) return text("Unauthorized", 401);

      let body: unknown;
      try {
        body = await request.json();
      } catch {
        return text("Invalid JSON body", 400);
      }

      if (
        !body ||
        typeof body !== "object" ||
        !("data" in body) ||
        !("expectedRevision" in body)
      ) {
        return text("Expected data and expectedRevision", 400);
      }

      const payload = body as { data: unknown; expectedRevision: unknown };
      if (
        payload.expectedRevision !== null &&
        (typeof payload.expectedRevision !== "string" ||
          Number.isNaN(Date.parse(payload.expectedRevision)))
      ) {
        return text("Invalid expectedRevision", 400);
      }

      const timestamp = now();
      const updatedAt =
        payload.expectedRevision === null
          ? timestamp
          : new Date(
              Math.max(timestamp.getTime(), Date.parse(payload.expectedRevision as string) + 1),
            );

      if (payload.expectedRevision === null) {
        const inserted = await store.insertIfAbsent(user.id, payload.data, updatedAt);
        if (!inserted) return json({ error: "Revision conflict" }, 409);
        return json({ ok: true, revision: inserted.toISOString() });
      }

      const updated = await store.updateIfRevision(
        user.id,
        new Date(payload.expectedRevision as string),
        payload.data,
        updatedAt,
      );
      if (!updated) return json({ error: "Revision conflict" }, 409);
      return json({ ok: true, revision: updated.toISOString() });
    },
  };
}
