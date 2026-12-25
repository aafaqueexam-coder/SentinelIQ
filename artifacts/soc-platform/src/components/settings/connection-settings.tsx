import {
  getListWazuhConnectionsQueryKey, useDeleteWazuhConnection, useListWazuhConnections, useTestWazuhConnection,
} from "@workspace/api-client-react";
import { useQueryClient } from "@tanstack/react-query";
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
  connected: "Reachable",
  error: "Not reachable",
};

export function ConnectionSettings() {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const { data: connections, isLoading, isError } = useListWazuhConnections();
  const { mutateAsync: testConnection, isPending: isTesting, variables: testing } = useTestWazuhConnection();
  const { mutateAsync: deleteConnection } = useDeleteWazuhConnection();
  const refresh = () => queryClient.invalidateQueries({ queryKey: getListWazuhConnectionsQueryKey() });

  const handleTest = async (id: string) => {
    try {
      const result = await testConnection({ id });
      toast({
        title: result.success ? "Address reachable" : "Address not reachable",
        description: result.message,
        variant: result.success ? "default" : "destructive",
      });
    } catch (error) {
      toast({ title: "Could not check the address", description: apiErrorMessage(error), variant: "destructive" });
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
      <CardHeader className="flex flex-row items-start justify-between gap-4 space-y-0">
        <div className="space-y-1.5">
          <CardTitle className="text-lg">Wazuh connections</CardTitle>
          <CardDescription>
            Collecting data from Wazuh is not available yet. You can save connections now so they are ready.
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
              <TableHead><span className="sr-only">Actions</span></TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {!connections?.length ? (
              <TableRow>
                <TableCell colSpan={5} className="h-24 text-center text-muted-foreground">
                  {isLoading ? "Loading…" : isError ? "Could not load connections. Please reload the page." : "No connections yet."}
                </TableCell>
              </TableRow>
            ) : connections.map((connection) => (
              <TableRow key={connection.id}>
                <TableCell className="font-medium">{connection.name}</TableCell>
                <TableCell className="break-all">{connection.apiUrl}</TableCell>
                <TableCell>{connection.username}</TableCell>
                <TableCell><Badge variant="outline">{STATUS_LABELS[connection.status] ?? connection.status}</Badge></TableCell>
                <TableCell>
                  <div className="flex items-center justify-end gap-1">
                    <Button variant="outline" size="sm" disabled={isTesting} onClick={() => handleTest(connection.id)}>
                      {isTesting && testing?.id === connection.id ? "Checking…" : "Check address"}
                    </Button>
                    <ConnectionDialog connection={connection}>
                      <Button variant="ghost" size="icon" aria-label={`Edit ${connection.name}`}><Pencil className="h-4 w-4" /></Button>
                    </ConnectionDialog>
                    <ConfirmDelete
                      label={`Remove ${connection.name}`}
                      title={`Remove ${connection.name}?`}
                      description="The saved address and password are deleted."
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
