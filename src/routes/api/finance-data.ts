import { createFileRoute } from "@tanstack/react-router";
import type {} from "@tanstack/react-start";
import { and, eq } from "drizzle-orm";
import { auth } from "@/lib/auth";
import { db } from "@/lib/db/client";
import { financeData } from "@/lib/db/schema";
import { createFinanceDataHandlers } from "@/lib/finance-data-api";

const handlers = createFinanceDataHandlers({
  getUser: async (request) => {
    const session = await auth.api.getSession({ headers: request.headers });
    return session?.user ? { id: session.user.id } : null;
  },
  store: {
    get: async (userId) => {
      const rows = await db()
        .select()
        .from(financeData)
        .where(eq(financeData.userId, userId))
        .limit(1);
      const row = rows[0];
      return row ? { data: row.data, updatedAt: row.updatedAt } : null;
    },
    insertIfAbsent: async (userId, data, updatedAt) => {
      const inserted = await db()
        .insert(financeData)
        .values({ userId, data, updatedAt })
        .onConflictDoNothing({ target: financeData.userId })
        .returning({ updatedAt: financeData.updatedAt });
      return inserted[0]?.updatedAt ?? null;
    },
    updateIfRevision: async (userId, expectedRevision, data, updatedAt) => {
      const updated = await db()
        .update(financeData)
        .set({ data, updatedAt })
        .where(
          and(
            eq(financeData.userId, userId),
            eq(financeData.updatedAt, expectedRevision),
          ),
        )
        .returning({ updatedAt: financeData.updatedAt });
      return updated[0]?.updatedAt ?? null;
    },
  },
});

export const Route = createFileRoute("/api/finance-data")({
  server: {
    handlers: {
      GET: ({ request }) => handlers.GET(request),
      PUT: ({ request }) => handlers.PUT(request),
    },
  },
});
