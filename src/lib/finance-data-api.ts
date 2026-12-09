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

      let record = await store.get(user.id);
      if (!record) return json({ data: null, revision: null });

      // Remove the previously imported all-history calendar backlog before the
      // account snapshot reaches the browser. This is local app-data cleanup only;
      // Google Calendar is never modified by this endpoint.
      const snapshot = record.data && typeof record.data === "object"
        ? record.data as Record<string, unknown>
        : null;
      const personalOS = snapshot?.personalOS && typeof snapshot.personalOS === "object"
        ? snapshot.personalOS as Record<string, unknown>
        : null;
      const tasks = Array.isArray(personalOS?.tasks) ? personalOS.tasks : null;
      const calendar = personalOS?.calendar && typeof personalOS.calendar === "object"
        ? personalOS.calendar as Record<string, unknown>
        : null;
      const timezone = typeof calendar?.timezone === "string" && calendar.timezone
        ? calendar.timezone
        : "Africa/Nairobi";
      const parts = new Intl.DateTimeFormat("en-CA", {
        timeZone: timezone,
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
      }).formatToParts(now());
      const today = `${parts.find((part) => part.type === "year")?.value}-${parts.find((part) => part.type === "month")?.value}-${parts.find((part) => part.type === "day")?.value}`;
      const retainedTasks = tasks?.filter((task) => {
        if (!task || typeof task !== "object") return true;
        const item = task as Record<string, unknown>;
        return item.source !== "google_calendar" || item.dueDate === today;
      }) ?? null;

      if (tasks && retainedTasks && retainedTasks.length !== tasks.length && snapshot && personalOS) {
        const cleanedData = {
          ...snapshot,
          personalOS: { ...personalOS, tasks: retainedTasks },
        };
        const updatedAt = new Date(Math.max(now().getTime(), record.updatedAt.getTime() + 1));
        const savedRevision = await store.updateIfRevision(user.id, record.updatedAt, cleanedData, updatedAt);
        if (savedRevision) {
          record = { data: cleanedData, updatedAt: savedRevision };
        } else {
          // A concurrent user save won the race. Re-read it and filter the
          // response without overwriting that newer revision.
          record = await store.get(user.id) ?? record;
          const latest = record.data && typeof record.data === "object"
            ? record.data as Record<string, unknown>
            : null;
          const latestPersonal = latest?.personalOS && typeof latest.personalOS === "object"
            ? latest.personalOS as Record<string, unknown>
            : null;
          const latestTasks = Array.isArray(latestPersonal?.tasks) ? latestPersonal.tasks : null;
          if (latest && latestPersonal && latestTasks) {
            record = {
              ...record,
              data: {
                ...latest,
                personalOS: {
                  ...latestPersonal,
                  tasks: latestTasks.filter((task) => {
                    if (!task || typeof task !== "object") return true;
                    const item = task as Record<string, unknown>;
                    return item.source !== "google_calendar" || item.dueDate === today;
                  }),
                },
              },
            };
          }
        }
      }

      return json({
        data: record.data,
        revision: record.updatedAt.toISOString(),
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
