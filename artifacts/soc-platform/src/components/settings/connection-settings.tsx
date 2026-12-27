import {
  getListAgentsQueryKey, getListAlertsQueryKey, getListWazuhConnectionsQueryKey, useDeleteWazuhConnection, useListWazuhConnections,
  useSyncWazuhConnection, useTestWazuhConnection,
} from "@workspace/api-client-react";
import { useQueryClient } from "@tanstack/react-query";
import { formatDistanceToNow } from "date-fns";
import { Pencil, Plus } from "lucide-react";
import { ConfirmDelete } from "@/components/settings/confirm-delete";
import { ConnectionDialog } from "@/components/settings/connection-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useToast } from "@/hooks/use-toast";
import { apiErrorMessage } from "@/lib/api-error";

const STATUS_LABELS: Record<string, string> = {
  pending: "Not checked",
  connected: "Connected",
  error: "Problem",
};

export function ConnectionSettings() {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const { data: connections, isLoading, isError } = useListWazuhConnections();
  const { mutateAsync: testConnection, isPending: isTesting, variables: testing } = useTestWazuhConnection();
  const { mutateAsync: syncConnection, isPending: isSyncing, variables: syncing } = useSyncWazuhConnection();
  const { mutateAsync: deleteConnection } = useDeleteWazuhConnection();
  const isBusy = isTesting || isSyncing;
  const refresh = () => Promise.all([
    queryClient.invalidateQueries({ queryKey: getListWazuhConnectionsQueryKey() }),
    queryClient.invalidateQueries({ queryKey: getListAgentsQueryKey() }),
    queryClient.invalidateQueries({ queryKey: getListAlertsQueryKey() }),
  ]);

  const handleTest = async (id: string) => {
    try {
      const result = await testConnection({ id });
      toast({
        title: result.success ? "Connection works" : "Connection failed",
        description: result.message,
        variant: result.success ? "default" : "destructive",
      });
    } catch (error) {
      toast({ title: "Could not test the connection", description: apiErrorMessage(error), variant: "destructive" });
    }
    await refresh();
  };

  const handleSync = async (id: string) => {
    try {
      const result = await syncConnection({ id });
      toast({
        title: result.success ? "Sync complete" : "Sync failed",
        description: result.message,
        variant: result.success ? "default" : "destructive",
      });
    } catch (error) {
      toast({ title: "Sync failed", description: apiErrorMessage(error), variant: "destructive" });
    }
    await refresh();
  };

  const handleDelete = async (id: string) => {
    try {
      await deleteConnection({ id });
      toast({ title: "Connection removed" });
    } catch (error) {
      toast({ title: "Could not remove the connection", description: apiErrorMessage(error), variant: "destructive" });
    }
    await refresh();
  };

  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-4 space-y-0">
        <div className="flex-1 basis-60 space-y-1.5">
          <CardTitle className="text-lg">Wazuh connections</CardTitle>
          <CardDescription>
            Agents and alerts are updated automatically every few minutes, vulnerabilities every hour.
          </CardDescription>
        </div>
        <ConnectionDialog><Button size="sm"><Plus className="h-4 w-4 mr-2" />Add connection</Button></ConnectionDialog>
      </CardHeader>
      <CardContent>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Name</TableHead>
              <TableHead>Address</TableHead>
              <TableHead>Username</TableHead>
              <TableHead>Status</TableHead>
              <TableHead>Last sync</TableHead>
              <TableHead><span className="sr-only">Actions</span></TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {!connections?.length ? (
              <TableRow>
                <TableCell colSpan={6} className="h-24 text-center text-muted-foreground">
                  {isLoading ? "Loading…" : isError ? "Could not load connections. Please reload the page." : "No connections yet."}
                </TableCell>
              </TableRow>
            ) : connections.map((connection) => (
              <TableRow key={connection.id}>
                <TableCell className="font-medium">{connection.name}</TableCell>
                <TableCell className="break-all">{connection.apiUrl}</TableCell>
                <TableCell>{connection.username}</TableCell>
                <TableCell>
                  <Badge variant="outline">{STATUS_LABELS[connection.status] ?? connection.status}</Badge>
                  {connection.lastSyncError && <p className="mt-1 max-w-[260px] text-xs text-red-400">{connection.lastSyncError}</p>}
                </TableCell>
                <TableCell className="text-sm text-muted-foreground">
                  {connection.lastSyncAt ? formatDistanceToNow(new Date(connection.lastSyncAt), { addSuffix: true }) : "Never"}
                  {connection.agentCount != null && <div className="text-xs">{connection.agentCount} {connection.agentCount === 1 ? "agent" : "agents"}</div>}
                  {!connection.indexerUrl && <div className="text-xs">Alerts and vulnerabilities not set up</div>}
                </TableCell>
                <TableCell>
                  <div className="flex items-center justify-end gap-1">
                    <Button variant="outline" size="sm" disabled={isBusy} onClick={() => handleTest(connection.id)}>
                      {isTesting && testing?.id === connection.id ? "Testing…" : "Test"}
                    </Button>
                    <Button size="sm" disabled={isBusy} onClick={() => handleSync(connection.id)}>
                      {isSyncing && syncing?.id === connection.id ? "Syncing…" : "Sync now"}
                    </Button>
                    <ConnectionDialog connection={connection}>
                      <Button variant="ghost" size="icon" aria-label={`Edit ${connection.name}`}><Pencil className="h-4 w-4" /></Button>
                    </ConnectionDialog>
                    <ConfirmDelete
                      label={`Remove ${connection.name}`}
                      title={`Remove ${connection.name}?`}
                      description="The saved addresses and passwords are deleted, and so are the agents and vulnerabilities collected from it. Alerts are kept."
                      onConfirm={() => handleDelete(connection.id)}
                    />
                  </div>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  );
}
