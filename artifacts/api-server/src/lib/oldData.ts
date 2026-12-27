import {
  aiConversationsTable, aiEntityAnalysesTable, aiMessagesTable, alertAnalysesTable, alertsTable, auditLogTable, db, incidentNotesTable, incidentsTable,
  vulnerabilitiesTable, type DataKind,
} from "@workspace/db";
import { and, eq, inArray, lt } from "drizzle-orm";
import type { PgColumn, PgTable } from "drizzle-orm/pg-core";
import type { AuditCategory } from "./auditLog";

type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

interface Source {
  table: PgTable & { id: PgColumn; organizationId: PgColumn };
  /** Decides how old an entry is. */
  date: PgColumn;
  /** Only entries with this status are deleted. */
  finished?: { column: PgColumn; status: string };
  /** Removes what belongs to the entries. */
  deleteRelated?: (tx: Transaction, ids: string[]) => Promise<void>;
}

interface Kind {
  sources: Source[];
  minDays: number;
  singular: string;
  plural: string;
  category: AuditCategory;
}

const deleteAnalyses = (tx: Transaction, type: string, ids: string[]) =>
  tx.delete(aiEntityAnalysesTable).where(and(eq(aiEntityAnalysesTable.entityType, type), inArray(aiEntityAnalysesTable.entityId, ids)));

/** Open vulnerabilities and unresolved incidents are always kept. */
export const OLD_DATA: Record<DataKind, Kind> = {
  vulnerabilities: {
    minDays: 90, singular: "fixed vulnerability", plural: "fixed vulnerabilities", category: "vulnerabilities",
    sources: [{
      table: vulnerabilitiesTable, date: vulnerabilitiesTable.patchedAt,
      finished: { column: vulnerabilitiesTable.status, status: "fixed" },
      deleteRelated: async (tx, ids) => { await deleteAnalyses(tx, "vulnerability", ids); },
    }],
  },
  incidents: {
    minDays: 90, singular: "resolved incident", plural: "resolved incidents", category: "incidents",
    sources: [{
      table: incidentsTable, date: incidentsTable.resolvedAt,
      finished: { column: incidentsTable.status, status: "resolved" },
      deleteRelated: async (tx, ids) => {
        await deleteAnalyses(tx, "incident", ids);
        await tx.delete(incidentNotesTable).where(inArray(incidentNotesTable.incidentId, ids));
        // From now on, they are kept as long as other alerts
        await tx.update(alertsTable).set({ incidentId: null }).where(inArray(alertsTable.incidentId, ids));
      },
    }],
  },
  "ai-answers": {
    minDays: 30, singular: "AI answer or conversation", plural: "AI answers and conversations", category: "settings",
    sources: [
      { table: alertAnalysesTable, date: alertAnalysesTable.generatedAt },
      { table: aiEntityAnalysesTable, date: aiEntityAnalysesTable.generatedAt },
      {
        table: aiConversationsTable, date: aiConversationsTable.updatedAt,
        deleteRelated: async (tx, ids) => { await tx.delete(aiMessagesTable).where(inArray(aiMessagesTable.conversationId, ids)); },
      },
    ],
  },
  // A year at least, so that nobody can quickly remove the traces of what they did
  "activity-log": {
    minDays: 365, singular: "activity log entry", plural: "activity log entries", category: "settings",
    sources: [{ table: auditLogTable, date: auditLogTable.createdAt }],
  },
};

export const describeCount = (kind: DataKind, count: number) => `${count} ${count === 1 ? OLD_DATA[kind].singular : OLD_DATA[kind].plural}`;

function isExpired({ table, date, finished }: Source, organizationId: string, days: number) {
  return and(
    eq(table.organizationId, organizationId),
    lt(date, new Date(Date.now() - days * 24 * 60 * 60 * 1000)),
    finished && eq(finished.column, finished.status),
  );
}

export async function countExpired(kind: DataKind, organizationId: string, days: number): Promise<number> {
  const counts = await Promise.all(OLD_DATA[kind].sources.map((source) => db.$count(source.table, isExpired(source, organizationId, days))));
  return counts.reduce((total, count) => total + count, 0);
}

/** Deletes up to a number of entries. Returns the date of each one. */
export async function deleteExpired(tx: Transaction, kind: DataKind, organizationId: string, days: number, limit: number): Promise<Date[]> {
  for (const source of OLD_DATA[kind].sources) {
    // Skips entries that someone is changing right now, for example to reopen an incident
    const expired = await tx.select({ id: source.table.id, date: source.date }).from(source.table as PgTable)
      .where(isExpired(source, organizationId, days)).limit(limit).for("update", { skipLocked: true });
    if (!expired.length) continue;
    const ids = expired.map(({ id }) => id as string);
    await source.deleteRelated?.(tx, ids);
    await tx.delete(source.table).where(inArray(source.table.id, ids));
    return expired.map(({ date }) => date as Date);
  }
  return [];
}
