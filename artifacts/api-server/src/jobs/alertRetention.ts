import { alertAnalysesTable, alertRetentionTable, alertsTable, db, type AlertRetention } from "@workspace/db";
import { and, eq, inArray, isNotNull, isNull, lt, lte, sql } from "drizzle-orm";
import { recordAutomaticChange } from "../lib/auditLog";
import { logger } from "../lib/logger";

const DAY_MS = 24 * 60 * 60 * 1000;
const RETRY_MS = 60 * 60 * 1000;
/** Small steps, so the sync and the website never wait long for a lock. */
const BATCH_SIZE = 2_000;

/** Also gives an admin a day to undo a change before anything is deleted. */
export const nextRun = () => new Date(Date.now() + DAY_MS);

/** Alerts linked to an incident are always kept. */
export function expiredAlerts(organizationId: string, days: number) {
  return and(
    eq(alertsTable.organizationId, organizationId),
    lt(alertsTable.timestamp, new Date(Date.now() - days * DAY_MS)),
    isNull(alertsTable.incidentId),
  );
}

/** Returns null when an admin changed the setting in the meantime. */
async function deleteBatch(organizationId: string, days: number): Promise<number | null> {
  return db.transaction(async (tx) => {
    const [current] = await tx
      .select({ alertDays: alertRetentionTable.alertDays })
      .from(alertRetentionTable)
      .where(eq(alertRetentionTable.organizationId, organizationId))
      .for("update");
    if (current?.alertDays !== days) return null;

    // Skips alerts that someone is changing right now, for example to link them to an incident
    const expired = await tx
      .select({ id: alertsTable.id, timestamp: alertsTable.timestamp })
      .from(alertsTable)
      .where(expiredAlerts(organizationId, days))
      .limit(BATCH_SIZE)
      .for("update", { skipLocked: true });
    if (expired.length === 0) return 0;
    const ids = expired.map(({ id }) => id);
    await tx.delete(alertAnalysesTable).where(inArray(alertAnalysesTable.alertId, ids));
    await tx.delete(alertsTable).where(inArray(alertsTable.id, ids));
    // Lets reports say that alerts are missing
    const newest = new Date(Math.max(...expired.map(({ timestamp }) => timestamp.getTime())));
    await tx.update(alertRetentionTable)
      .set({ alertsDeletedUntil: sql`greatest(${alertRetentionTable.alertsDeletedUntil}, ${newest.toISOString()}::timestamptz)` })
      .where(eq(alertRetentionTable.organizationId, organizationId));
    return ids.length;
  });
}

async function deleteExpired({ organizationId, alertDays }: AlertRetention): Promise<void> {
  if (alertDays === null) return;
  let deleted = 0;
  for (;;) {
    const count = await deleteBatch(organizationId, alertDays);
    deleted += count ?? 0;
    if (!count) break;
  }
  await db.transaction(async (tx) => {
    await tx
      .update(alertRetentionTable)
      .set({ lastRunAt: new Date(), lastDeletedCount: deleted })
      .where(eq(alertRetentionTable.organizationId, organizationId));
    if (deleted) await recordAutomaticChange(tx, organizationId, { category: "alerts", message: `deleted ${deleted} ${deleted === 1 ? "alert" : "alerts"} older than ${alertDays} days` });
  });
  logger.info({ organizationId, alertDays, deleted }, "Old alerts deleted");
}

/** Deletes old alerts of every organization whose turn it is. */
export async function runDueRetention(): Promise<void> {
  // Setting the next run first makes sure that only one server does the work
  const due = await db
    .update(alertRetentionTable)
    .set({ nextRunAt: nextRun() })
    .where(and(isNotNull(alertRetentionTable.alertDays), lte(alertRetentionTable.nextRunAt, new Date())))
    .returning();
  for (const settings of due) {
    try {
      await deleteExpired(settings);
    } catch (err) {
      logger.error({ err, organizationId: settings.organizationId }, "Deleting old alerts failed");
      await db
        .update(alertRetentionTable)
        .set({ nextRunAt: new Date(Date.now() + RETRY_MS) })
        .where(and(eq(alertRetentionTable.organizationId, settings.organizationId), eq(alertRetentionTable.nextRunAt, settings.nextRunAt!)));
    }
  }
}
