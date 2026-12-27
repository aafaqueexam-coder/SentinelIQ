/** Runs one background job right away, instead of waiting for its turn. */
import { sendDueNotifications } from "../../artifacts/api-server/src/jobs/notifications";
import { runDailyRuleTuning } from "../../artifacts/api-server/src/jobs/ruleTuningJob";
import { decryptCredential, encryptCredential } from "../../artifacts/api-server/src/lib/credentials";
import { encryptLegacyWebhookLinks } from "../../artifacts/api-server/src/lib/webhook";

/** Encrypted text that was changed, or was never encrypted, must not be accepted. */
function testCredentials() {
  const encrypted = encryptCredential("päss");
  const bytes = Buffer.from(encrypted.slice(3), "base64");
  bytes[bytes.length - 1] ^= 1;
  const refused = [`v1:${bytes.toString("base64")}`, "plain"].filter((text) => {
    try { decryptCredential(text); return false; } catch { return true; }
  });
  console.log(decryptCredential(encrypted) === "päss", refused.length);
}

const jobs: Record<string, () => unknown> = {
  notifications: sendDueNotifications, legacy: encryptLegacyWebhookLinks, "rule-tuning": runDailyRuleTuning, credentials: testCredentials,
};
await jobs[process.argv[2]]();
process.exit(0);
