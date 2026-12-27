import { db, type ReportSchedule, type ReportType } from "@workspace/db";
import { sql } from "drizzle-orm";
import { addDays, getDatabaseTimeZone, today } from "./calendar";
import { findPeriod } from "./reportContent";

/** The first day after a period, on which its report is made. */
const findRunDate = (type: ReportType, date: string) => (type === "daily" ? date : findPeriod(type, date).from);

/** The next moment after now at which a schedule is due. */
export async function findNextRun({ type, hour, timeZone }: Pick<ReportSchedule, "type" | "hour" | "timeZone">): Promise<Date> {
  const zone = getDatabaseTimeZone(timeZone);
  const date = today(timeZone);
  const thisRun = findRunDate(type, date);
  const nextRun = addDays(findPeriod(type, date).to, 1);
  const { rows } = await db.execute<{ this_run: number; next_run: number }>(sql`select
    extract(epoch from (${thisRun}::timestamp + ${hour}::int * interval '1 hour') at time zone ${zone})::float8 as this_run,
    extract(epoch from (${nextRun}::timestamp + ${hour}::int * interval '1 hour') at time zone ${zone})::float8 as next_run`);
  const seconds = rows[0].this_run * 1000 > Date.now() ? rows[0].this_run : rows[0].next_run;
  return new Date(seconds * 1000);
}

/** The day, week or month that ended last. */
export const findLastPeriod = (type: ReportType, timeZone: string) => {
  const date = today(timeZone);
  return findPeriod(type, addDays(findPeriod(type, date).from, -1));
};
