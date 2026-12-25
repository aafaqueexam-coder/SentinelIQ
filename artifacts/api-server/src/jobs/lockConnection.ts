import { wazuhConnectionsTable, type db, type WazuhConnection } from "@workspace/db";
import { eq } from "drizzle-orm";
import { WazuhError } from "../lib/wazuhHttp";

type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

/** Locks the connection, and stops if it was removed or its indexer was changed since the sync started. */
export async function lockIndexerConnection(tx: Transaction, connection: WazuhConnection): Promise<void> {
  const [current] = await tx
    .select({ indexerUrl: wazuhConnectionsTable.indexerUrl })
    .from(wazuhConnectionsTable)
    .where(eq(wazuhConnectionsTable.id, connection.id))
    .for("update");
  if (!current || current.indexerUrl !== connection.indexerUrl) {
    throw new WazuhError("The connection was changed during the sync. Try again.");
  }
}
