import { auditLogTable, type db } from "@workspace/db";
import { sql } from "drizzle-orm";

export const AUDIT_CATEGORIES = [
  "alerts", "incidents", "vulnerabilities", "people", "connections", "settings", "notifications", "reports", "rule-tuning",
] as const;
export type AuditCategory = (typeof AUDIT_CATEGORIES)[number];

type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

interface Entry {
  category: AuditCategory;
  message: string;
  targetId?: string;
}

/** Someone acting in an organization. Platform admins can act outside their own. */
interface Actor {
  organizationId: string;
  record: { id: string; name: string | null; email: string };
}

/** The default is when the transaction began, which can put parallel changes in the wrong order. */
const rightNow = sql`clock_timestamp()`;
const MAX_QUOTE_LENGTH = 120;

export function displayName(user: { name: string | null; email: string }): string {
  return user.name ?? user.email;
}

export function quote(text: string): string {
  return `"${text.length > MAX_QUOTE_LENGTH ? `${text.slice(0, MAX_QUOTE_LENGTH)}…` : text}"`;
}

type Value = string | number | boolean | null | undefined;

/** Describes a changed value, or returns nothing when it stays the same. An undefined new value means no change. */
export function describeChange(label: string, before: Value, after: Value): string[] {
  if (after === undefined || after === before) return [];
  return [`${label} from ${before ?? "none"} to ${after ?? "none"}`];
}

/** Same, for values that are secret or too long to show. */
export function describeHiddenChange(label: string, before: Value, after: Value): string[] {
  return after === undefined || after === before ? [] : [label];
}

/** Must run in the transaction of the change, so that neither is saved without the other. */
export async function recordChange(tx: Transaction, { organizationId, record }: Actor, entry: Entry): Promise<void> {
  await tx.insert(auditLogTable).values({
    ...entry, organizationId, userId: record.id, userName: displayName(record), userEmail: record.email, createdAt: rightNow,
  });
}

/** For changes that SentinelIQ makes by itself. */
export async function recordAutomaticChange(tx: Transaction | typeof db, organizationId: string, entry: Entry): Promise<void> {
  await tx.insert(auditLogTable).values({ ...entry, organizationId, userName: "SentinelIQ", createdAt: rightNow });
}
