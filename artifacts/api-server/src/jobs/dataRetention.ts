import { dataRetentionTable, db, type DataRetention } from "@workspace/db";
import { and, eq, isNotNull, lte, sql } from "drizzle-orm";
import { recordAutomaticChange } from "../lib/auditLog";
import { logger } from "../lib/logger";
import { deleteExpired, describeCount, OLD_DATA } from "../lib/oldData";
import { nextRun } from "./alertRetention";

const RETRY_MS = 60 * 60 * 1000;
/** Small steps, so the sync and the website never wait long for a lock. */
const BATCH_SIZE = 2_000;

const isSetting = ({ organizationId, kind }: DataRetention) =>
  and(eq(dataRetentionTable.organizationId, organizationId), eq(dataRetentionTable.kind, kind));

/** Returns 0 when nothing is left, or when an admin changed the setting in the meantime. */
async function deleteBatch(settings: DataRetention, days: number): Promise<number> {
  return db.transaction(async (tx) => {
    const [current] = await tx.select({ days: dataRetentionTable.days }).from(dataRetentionTable).where(isSetting(settings)).for("update");
    if (current?.days !== days) return 0;
    const dates = await deleteExpired(tx, settings.kind, settings.organizationId, days, BATCH_SIZE);
    if (!dates.length) return 0;
    // Lets reports say that something is missing
    const newest = new Date(Math.max(...dates.map((date) => date.getTime())));
    await tx.update(dataRetentionTable)
      .set({ deletedUntil: sql`greatest(${dataRetentionTable.deletedUntil}, ${newest.toISOString()}::timestamptz)` }).where(isSetting(settings));
    return dates.length;
  });
}

async function runRetention(settings: DataRetention): Promise<void> {
  const { organizationId, kind, days } = settings;
  if (days === null) return;
  let deleted = 0;
  for (;;) {
    const count = await deleteBatch(settings, days);
    if (!count) break;
    deleted += count;
  }
  await db.transaction(async (tx) => {
    await tx.update(dataRetentionTable).set({ lastRunAt: new Date(), lastDeletedCount: deleted }).where(isSetting(settings));
    if (deleted) await recordAutomaticChange(tx, organizationId, { category: OLD_DATA[kind].category, message: `deleted ${describeCount(kind, deleted)} older than ${days} days` });
  });
  logger.info({ organizationId, kind, days, deleted }, "Old data deleted");
}

/** Deletes old data of every organization whose turn it is. */
export async function runDueDataRetention(): Promise<void> {
  // Setting the next run first makes sure that only one server does the work
  const due = await db.update(dataRetentionTable).set({ nextRunAt: nextRun() })
    .where(and(isNotNull(dataRetentionTable.days), lte(dataRetentionTable.nextRunAt, new Date()))).returning();
  for (const settings of due) {
    try {
      await runRetention(settings);
    } catch (err) {
      logger.error({ err, organizationId: settings.organizationId, kind: settings.kind }, "Deleting old data failed");
      await db.update(dataRetentionTable).set({ nextRunAt: new Date(Date.now() + RETRY_MS) })
        .where(and(isSetting(settings), eq(dataRetentionTable.nextRunAt, settings.nextRunAt!)));
    }
  }
}
