import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { db, wazuhConnectionsTable } from "@workspace/db";
import { and, eq, notLike } from "drizzle-orm";
import { logger } from "./logger";

const PREFIX = "v1:";
const IV_BYTES = 12;
const TAG_BYTES = 16;

export class EncryptionKeyMissingError extends Error {
  constructor() {
    super("CREDENTIALS_ENCRYPTION_KEY is not set");
  }
}

function loadKey(): Buffer | null {
  const raw = process.env.CREDENTIALS_ENCRYPTION_KEY?.trim();
  if (!raw) return null;
  if (!/^[0-9a-f]{64}$/i.test(raw)) {
    throw new Error("CREDENTIALS_ENCRYPTION_KEY must be 64 hex characters. Generate one with: openssl rand -hex 32");
  }
  return Buffer.from(raw, "hex");
}

// Read once at startup so a malformed key stops the server instead of failing later
const key = loadKey();

function requireKey(): Buffer {
  if (!key) throw new EncryptionKeyMissingError();
  return key;
}

/** Encrypts with AES-256-GCM. Output: "v1:" + base64(iv + tag + ciphertext). */
export function encryptCredential(plaintext: string): string {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv("aes-256-gcm", requireKey(), iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  return PREFIX + Buffer.concat([iv, cipher.getAuthTag(), ciphertext]).toString("base64");
}

/** Throws if the value was changed or encrypted with a different key. */
export function decryptCredential(stored: string): string {
  if (!stored.startsWith(PREFIX)) throw new Error("Credential is not encrypted");
  const data = Buffer.from(stored.slice(PREFIX.length), "base64");
  const decipher = createDecipheriv("aes-256-gcm", requireKey(), data.subarray(0, IV_BYTES), { authTagLength: TAG_BYTES });
  decipher.setAuthTag(data.subarray(IV_BYTES, IV_BYTES + TAG_BYTES));
  return Buffer.concat([decipher.update(data.subarray(IV_BYTES + TAG_BYTES)), decipher.final()]).toString("utf8");
}

/** Encrypts Wazuh passwords saved in plain text by earlier versions. Safe to run repeatedly. */
export async function encryptLegacyCredentials(): Promise<void> {
  if (!key) {
    logger.warn("CREDENTIALS_ENCRYPTION_KEY is not set: Wazuh passwords and webhook links cannot be saved");
    return;
  }
  const rows = await db
    .select({ id: wazuhConnectionsTable.id, password: wazuhConnectionsTable.encryptedPassword })
    .from(wazuhConnectionsTable)
    .where(notLike(wazuhConnectionsTable.encryptedPassword, `${PREFIX}%`));
  for (const row of rows) {
    // Matching the old value avoids overwriting a password changed in the meantime
    await db
      .update(wazuhConnectionsTable)
      .set({ encryptedPassword: encryptCredential(row.password) })
      .where(and(eq(wazuhConnectionsTable.id, row.id), eq(wazuhConnectionsTable.encryptedPassword, row.password)));
  }
  if (rows.length) logger.info({ count: rows.length }, "Encrypted Wazuh passwords stored in plain text");
}
