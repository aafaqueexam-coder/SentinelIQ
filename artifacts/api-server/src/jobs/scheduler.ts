import cron from "node-cron";
import { runDueRetention } from "./alertRetention";
import { runRuleTuningJob } from "./ruleTuningJob";
import { syncDueConnections } from "./wazuhSync";
import { logger } from "../lib/logger";

const ORGS = ["demo-org"];

export function startScheduler(): void {
  cron.schedule("0 2 * * *", async () => {
    logger.info("Scheduled rule tuning job triggered (daily 2 AM)");
    for (const orgId of ORGS) {
      try {
        await runRuleTuningJob(orgId, "scheduler");
      } catch (err) {
        logger.error({ err, orgId }, "Scheduled rule tuning job failed");
      }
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

  logger.info("Scheduler started — rule tuning runs daily at 02:00, Wazuh connections and old alerts are checked every minute");
}
