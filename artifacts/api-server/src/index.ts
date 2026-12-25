import app from "./app";
import { logger } from "./lib/logger";
import { encryptLegacyCredentials } from "./lib/credentials";

const rawPort = process.env["PORT"];

if (!rawPort) {
  throw new Error(
    "PORT environment variable is required but was not provided.",
  );
}

const port = Number(rawPort);

if (Number.isNaN(port) || port <= 0) {
  throw new Error(`Invalid PORT value: "${rawPort}"`);
}

encryptLegacyCredentials().catch((err) => {
  logger.error({ err }, "Failed to encrypt Wazuh passwords stored in plain text");
});

app.listen(port, (err) => {
  if (err) {
    logger.error({ err }, "Error listening on port");
    process.exit(1);
  }

  logger.info({ port }, "Server listening");
});
