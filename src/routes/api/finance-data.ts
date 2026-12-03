import { createFileRoute } from "@tanstack/react-router";
import type {} from "@tanstack/react-start";
import { and, eq } from "drizzle-orm";
import { auth } from "@/lib/auth";
import { db } from "@/lib/db/client";
import { financeData } from "@/lib/db/schema";

async function requireUser(request: Request) {
  const session = await auth.api.getSession({ headers: request.headers });
  if (!session) return null;
  return session.user;
}

export const Route = createFileRoute("/api/finance-data")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const user = await requireUser(request);
        if (!user) return new Response("Unauthorized", { status: 401 });

        const rows = await db()
          .select()
          .from(financeData)
          .where(eq(financeData.userId, user.id))
          .limit(1);

        // No row yet just means this user hasn't saved anything to the
        // cloud — the client falls back to its default/local state.
        return Response.json({ data: rows[0]?.data ?? null, revision: rows[0]?.updatedAt?.toISOString() ?? null });
      },

      PUT: async ({ request }) => {
        const user = await requireUser(request);
        if (!user) return new Response("Unauthorized", { status: 401 });

        let body: unknown;
        try {
          body = await request.json();
        } catch {
          return new Response("Invalid JSON body", { status: 400 });
        }

        if (!body || typeof body !== "object" || !("data" in body) || !("expectedRevision" in body)) {
          return new Response("Expected data and expectedRevision", { status: 400 });
        }

        const payload = body as { data: unknown; expectedRevision: string | null };
        if (payload.expectedRevision !== null && (
          typeof payload.expectedRevision !== "string" ||
          Number.isNaN(Date.parse(payload.expectedRevision))
        )) {
          return new Response("Invalid expectedRevision", { status: 400 });
        }

        const now = payload.expectedRevision === null
          ? new Date()
          : new Date(Math.max(Date.now(), Date.parse(payload.expectedRevision) + 1));
        if (payload.expectedRevision === null) {
          const inserted = await db()
            .insert(financeData)
            .values({ userId: user.id, data: payload.data, updatedAt: now })
            .onConflictDoNothing({ target: financeData.userId })
            .returning({ updatedAt: financeData.updatedAt });

          if (!inserted.length) return Response.json({ error: "Revision conflict" }, { status: 409 });
          return Response.json({ ok: true, revision: inserted[0].updatedAt.toISOString() });
        }

        const updated = await db()
          .update(financeData)
          .set({ data: payload.data, updatedAt: now })
          .where(and(eq(financeData.userId, user.id), eq(financeData.updatedAt, new Date(payload.expectedRevision))))
          .returning({ updatedAt: financeData.updatedAt });

        if (!updated.length) return Response.json({ error: "Revision conflict" }, { status: 409 });
        return Response.json({ ok: true, revision: updated[0].updatedAt.toISOString() });
      },
    },
  },
});
