import { db, reportSchedulesTable, reportsTable, type ReportSchedule } from "@workspace/db";
import { and, eq, isNotNull, isNull, lte, or } from "drizzle-orm";
import { recordAutomaticChange } from "../lib/auditLog";
import { DeliveryError } from "../lib/deliveryError";
import { PartlyDeliveredError, sendEmail } from "../lib/email";
import { buildReportEmail } from "../lib/emailContent";
import { logger } from "../lib/logger";
import { buildReportContent } from "../lib/reportContent";
import { findLastPeriod, findNextRun } from "../lib/reportSchedule";

/** Longer than a report takes. Afterwards another server may try. */
const CLAIM_MS = 5 * 60 * 1000;
const RETRY_MS = 10 * 60 * 1000;
const GIVE_UP_AFTER_MS = 24 * 60 * 60 * 1000;

const inFuture = (ms: number) => new Date(Date.now() + ms);

async function createReport(schedule: ReportSchedule): Promise<ReportSchedule> {
  const { id, organizationId, type, timeZone } = schedule;
  const { from, to } = findLastPeriod(type, timeZone);
  const [content, nextRunAt] = await Promise.all([buildReportContent(organizationId, { type, from, to, timeZone }), findNextRun(schedule)]);
  return db.transaction(async (tx) => {
    const [report] = await tx.insert(reportsTable)
      .values({ organizationId, type, period: from, status: "ready", content, generatedAt: new Date() }).returning({ id: reportsTable.id });
    await recordAutomaticChange(tx, organizationId, { category: "reports", message: `created the ${type} report for ${from}`, targetId: report.id });
    const [updated] = await tx.update(reportSchedulesTable)
      .set({ nextRunAt, lastRunAt: new Date(), lastError: null, unsentReportId: report.id }).where(eq(reportSchedulesTable.id, id)).returning();
    // Deleted meanwhile
    return updated ?? { ...schedule, unsentReportId: null };
  });
}

async function sendUnsent({ unsentReportId, recipients }: ReportSchedule): Promise<void> {
  if (!unsentReportId || !recipients.length) return;
  const [report] = await db.select().from(reportsTable).where(eq(reportsTable.id, unsentReportId));
  if (report?.content) await sendEmail({ recipients, ...buildReportEmail(report, report.content) });
}

async function run(claimed: ReportSchedule): Promise<void> {
  let schedule = claimed;
  const save = (values: Partial<ReportSchedule>) => db.update(reportSchedulesTable).set(values).where(eq(reportSchedulesTable.id, schedule.id));
  try {
    if (schedule.nextRunAt <= new Date()) schedule = await createReport(schedule);
    await sendUnsent(schedule);
    await save({ unsentReportId: null, nextAttemptAt: null, lastError: null });
  } catch (err) {
    logger.warn({ err, scheduleId: schedule.id }, "A scheduled report failed");
    if (err instanceof PartlyDeliveredError) { await save({ unsentReportId: null, nextAttemptAt: null, lastError: err.message }); return; }
    const givesUp = schedule.unsentReportId !== null && (schedule.lastRunAt?.getTime() ?? 0) < Date.now() - GIVE_UP_AFTER_MS;
    const lastError = err instanceof DeliveryError ? err.message : "Something went wrong in SentinelIQ. The server log says more.";
    await save({ lastError, ...(givesUp ? { unsentReportId: null, nextAttemptAt: null } : { nextAttemptAt: inFuture(RETRY_MS) }) });
  }
}

/** Creates the reports that are due, and sends those that could not be sent before. */
export async function runDueReportSchedules(): Promise<void> {
  // Setting the next attempt first makes sure that only one server does the work
  const due = await db.update(reportSchedulesTable).set({ nextAttemptAt: inFuture(CLAIM_MS) })
    .where(and(
      eq(reportSchedulesTable.enabled, true),
      or(lte(reportSchedulesTable.nextRunAt, new Date()), isNotNull(reportSchedulesTable.unsentReportId)),
      or(isNull(reportSchedulesTable.nextAttemptAt), lte(reportSchedulesTable.nextAttemptAt, new Date())),
    )).returning();
  // One after the other, because a report reads a lot of data
  for (const schedule of due) await run(schedule);
}
