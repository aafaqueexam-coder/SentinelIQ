import cron from "node-cron";
import { runDueRetention } from "./alertRetention";
import { runDueDataRetention } from "./dataRetention";
import { sendDueNotifications } from "./notifications";
import { runDueReportSchedules } from "./reportSchedules";
import { runDailyRuleTuning } from "./ruleTuningJob";
import { syncDueConnections } from "./wazuhSync";
import { logger } from "../lib/logger";

export function startScheduler(): void {
  cron.schedule("0 2 * * *", async () => {
    logger.info("Scheduled rule tuning job triggered (daily 2 AM)");
    try {
      await runDailyRuleTuning();
    } catch (err) {
      logger.error({ err }, "Scheduled rule tuning failed");
    }
  });

  cron.schedule("* * * * *", async () => {
    try {
      await syncDueConnections();
    } catch (err) {
      logger.error({ err }, "Scheduled Wazuh sync failed");
    }
  });

  cron.schedule("* * * * *", async () => {
    try {
      await runDueRetention();
    } catch (err) {
      logger.error({ err }, "Checking for old alerts failed");
    }
  });

  cron.schedule("* * * * *", async () => {
    try {
      await runDueDataRetention();
    } catch (err) {
      logger.error({ err }, "Checking for other old data failed");
    }
  });

  cron.schedule("* * * * *", async () => {
    try {
      await sendDueNotifications();
    } catch (err) {
      logger.error({ err }, "Sending notifications failed");
    }
  });

  cron.schedule("* * * * *", async () => {
    try {
      await runDueReportSchedules();
    } catch (err) {
      logger.error({ err }, "Checking for scheduled reports failed");
    }
  });

  logger.info("Scheduler started — rule tuning runs daily at 02:00, everything else is checked every minute");
}
