import { alertsTable, db, incidentsTable } from "@workspace/db";
import { and, eq, inArray, sql } from "drizzle-orm";

type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

/** Recounts the alerts of each incident. Empty ids are ignored. */
async function refreshAlertCounts(tx: Transaction, incidentIds: (string | null)[]): Promise<void> {
  const ids = [...new Set(incidentIds.filter((id) => id !== null))].sort();
  for (const id of ids) {
    // Locked first, so a parallel change is counted too
    await tx.select({ id: incidentsTable.id }).from(incidentsTable).where(eq(incidentsTable.id, id)).for("update");
    const [{ count }] = await tx.select({ count: sql<number>`count(*)::int` }).from(alertsTable).where(eq(alertsTable.incidentId, id));
    await tx.update(incidentsTable).set({ alertCount: count }).where(eq(incidentsTable.id, id));
  }
}

/** Moves alerts to an incident, or out of any incident when it is null. Returns how many alerts exist. */
export async function moveAlerts(
  tx: Transaction,
  organizationId: string,
  alertIds: string[],
  incidentId: string | null,
): Promise<number> {
  const inOrganization = and(eq(alertsTable.organizationId, organizationId), inArray(alertsTable.id, alertIds));
  const previous = await tx
    .select({ incidentId: alertsTable.incidentId })
    .from(alertsTable)
    .where(inOrganization)
    .orderBy(alertsTable.id)
    .for("update");
  await tx.update(alertsTable).set({ incidentId }).where(inOrganization);
  await refreshAlertCounts(tx, [incidentId, ...previous.map((alert) => alert.incidentId)]);
  return previous.length;
}
