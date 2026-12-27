import { createTransport } from "nodemailer";
import { DeliveryError } from "./deliveryError";

const TIMEOUT_MS = 20_000;
const MAX_RECIPIENTS = 20;
const ADDRESS = /^[^\s@<>()[\]\\,;:"]{1,64}@[a-z0-9](?:[a-z0-9-]{0,62}\.)+[a-z0-9-]{2,63}$/i;

interface Email {
  recipients: string[];
  subject: string;
  text: string;
  html: string;
}

function loadSettings() {
  const { SMTP_HOST: host, SMTP_PORT, SMTP_USER: user, SMTP_PASSWORD: pass, EMAIL_FROM: sender } = process.env;
  if (!host) return null;
  const port = Number(SMTP_PORT || 587);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("SMTP_PORT must be a port number such as 587");
  if (!sender || !ADDRESS.test(sender)) throw new Error("EMAIL_FROM must be the address that SentinelIQ sends from, such as sentineliq@example.com");
  return {
    sender,
    transport: createTransport({
      host, port,
      secure: port === 465,
      // Never sends the password without encryption
      ...(user && { auth: { user, pass: pass ?? "" }, requireTLS: true }),
      connectionTimeout: TIMEOUT_MS, greetingTimeout: TIMEOUT_MS, socketTimeout: TIMEOUT_MS,
      disableFileAccess: true, disableUrlAccess: true,
    }),
  };
}

// Read once at startup so that a mistake stops the server instead of failing later
const settings = loadSettings();

export const isEmailSetUp = () => settings !== null;

/** Accepts a list of addresses. The same address is kept only once. */
export function parseRecipients(value: unknown): string[] {
  if (!Array.isArray(value)) throw new DeliveryError("Recipients must be a list of email addresses");
  const addresses = [...new Set(value.map((address) => (typeof address === "string" ? address.trim().toLowerCase() : "")))];
  const wrong = addresses.find((address) => !ADDRESS.test(address));
  if (wrong !== undefined) throw new DeliveryError(`"${wrong.slice(0, 100)}" is not an email address`);
  if (addresses.length > MAX_RECIPIENTS) throw new DeliveryError(`An email can go to up to ${MAX_RECIPIENTS} addresses`);
  return addresses;
}

function explain(err: unknown): string {
  const { code } = err as { code?: string };
  if (code === "EAUTH") return "The mail server refused the username or password. Ask your administrator to check SMTP_USER and SMTP_PASSWORD.";
  if (code === "ETLS") return "The mail server does not offer an encrypted connection, so SentinelIQ did not send the password.";
  if (code === "EENVELOPE") return "The mail server refused the sender or all recipients. Check the addresses.";
  if (code === "EMESSAGE") return "The mail server refused the message.";
  return "The mail server could not be reached or stopped answering.";
}

export async function sendEmail({ recipients, subject, text, html }: Email): Promise<void> {
  if (!settings) throw new DeliveryError("Email is not set up on the server. Ask your administrator to set SMTP_HOST and EMAIL_FROM.");
  if (!recipients.length) throw new DeliveryError("Enter at least one email address.");
  let refused: string[];
  try {
    const result = await settings.transport.sendMail({
      from: { name: "SentinelIQ", address: settings.sender },
      to: recipients.map((address) => ({ name: "", address })),
      subject, text, html,
      // Keeps out-of-office replies away
      headers: { "Auto-Submitted": "auto-generated" },
    });
    refused = result.rejected;
  } catch (err) {
    throw new DeliveryError(explain(err), { cause: err });
  }
  // The others got it, so it must not be sent again
  if (refused.length) throw new PartlyDeliveredError(`Sent, but the mail server refused ${refused.join(", ")}.`);
}

/** Some recipients got the email. */
export class PartlyDeliveredError extends DeliveryError {}
