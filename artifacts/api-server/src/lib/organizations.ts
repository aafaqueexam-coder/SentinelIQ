import {
  alertsTable, db, incidentsTable, notificationChannelsTable, organizationsTable, reportSchedulesTable, reportsTable, usersTable, vulnerabilitiesTable, wazuhConnectionsTable,
} from "@workspace/db";
import { eq } from "drizzle-orm";

export const DEFAULT_ORG_ID = "demo-org";

type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

/** People and data can belong to the default organization before it has an entry of its own. */
export async function ensureDefaultOrganization(): Promise<void> {
  await db.insert(organizationsTable).values({ id: DEFAULT_ORG_ID, name: "Default organization", slug: DEFAULT_ORG_ID }).onConflictDoNothing();
}

export async function organizationExists(id: string): Promise<boolean> {
  return id === DEFAULT_ORG_ID || (await db.$count(organizationsTable, eq(organizationsTable.id, id))) > 0;
}

const CONTENTS = [
  { table: usersTable, singular: "person", plural: "people" },
  { table: wazuhConnectionsTable, singular: "Wazuh connection", plural: "Wazuh connections" },
  { table: alertsTable, singular: "alert", plural: "alerts" },
  { table: incidentsTable, singular: "incident", plural: "incidents" },
  { table: vulnerabilitiesTable, singular: "vulnerability", plural: "vulnerabilities" },
  { table: reportsTable, singular: "report", plural: "reports" },
  { table: reportSchedulesTable, singular: "report schedule", plural: "report schedules" },
  { table: notificationChannelsTable, singular: "notification channel", plural: "notification channels" },
];

/** What an organization still has, such as "2 people, 1 report". Empty when it can be deleted. */
export async function describeContents(tx: Transaction, organizationId: string): Promise<string> {
  const found: string[] = [];
  for (const { table, singular, plural } of CONTENTS) {
    const amount = await tx.$count(table, eq(table.organizationId, organizationId));
    if (amount) found.push(`${amount} ${amount === 1 ? singular : plural}`);
  }
  return found.join(", ");
}
