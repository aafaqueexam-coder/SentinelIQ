import { useListAgents, getListAgentsQueryKey } from "@workspace/api-client-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { formatDistanceToNow } from "date-fns";

export default function Agents() {
  const { data: agents, isLoading } = useListAgents({}, { query: { queryKey: getListAgentsQueryKey({}) } });

  const getStatusIndicator = (status: string) => {
    switch (status.toLowerCase()) {
      case 'active':
        return (
          <div className="flex items-center gap-2">
            <span className="relative flex h-2.5 w-2.5">
              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-green-400 opacity-75"></span>
              <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-green-500"></span>
            </span>
            <span className="text-green-500 font-medium text-sm">Active</span>
          </div>
        );
      case 'disconnected':
      case 'offline':
        return (
          <div className="flex items-center gap-2">
            <span className="h-2.5 w-2.5 rounded-full bg-red-500"></span>
            <span className="text-red-500 font-medium text-sm">Offline</span>
          </div>
        );
      case 'pending':
        return (
          <div className="flex items-center gap-2">
            <span className="h-2.5 w-2.5 rounded-full bg-yellow-500"></span>
            <span className="text-yellow-500 font-medium text-sm">Pending</span>
          </div>
        );
      case 'never_connected':
        return <span className="text-muted-foreground text-sm">Never connected</span>;
      default:
        return <span className="text-muted-foreground text-sm">{status}</span>;
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="text-3xl font-bold tracking-tight">Agent Inventory</h1>
      </div>

      <Card className="border-border bg-card">
        <CardHeader className="border-b border-border py-4">
          <CardTitle className="text-lg">Endpoints</CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          <Table>
            <TableHeader>
              <TableRow className="border-border hover:bg-transparent">
                <TableHead>Status</TableHead>
                <TableHead>Name</TableHead>
                <TableHead>IP Address</TableHead>
                <TableHead>OS</TableHead>
                <TableHead>Version</TableHead>
                <TableHead>Last Keepalive</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {isLoading ? (
                Array.from({ length: 5 }).map((_, i) => (
                  <TableRow key={i} className="border-border">
                    <TableCell><Skeleton className="h-4 w-20" /></TableCell>
                    <TableCell><Skeleton className="h-4 w-32" /></TableCell>
                    <TableCell><Skeleton className="h-4 w-24" /></TableCell>
                    <TableCell><Skeleton className="h-4 w-40" /></TableCell>
                    <TableCell><Skeleton className="h-4 w-16" /></TableCell>
                    <TableCell><Skeleton className="h-4 w-24" /></TableCell>
                  </TableRow>
                ))
              ) : agents?.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={6} className="h-24 text-center text-muted-foreground">
                    No agents found. An administrator can connect Wazuh under Settings.
                  </TableCell>
                </TableRow>
              ) : (
                agents?.map((agent) => (
                  <TableRow key={agent.id} className="border-border hover:bg-accent/50">
                    <TableCell>{getStatusIndicator(agent.status)}</TableCell>
                    <TableCell className="font-medium">{agent.name}</TableCell>
                    <TableCell className="font-mono text-sm text-muted-foreground">{agent.ip}</TableCell>
                    <TableCell className="text-sm">{agent.os}</TableCell>
                    <TableCell>
                      <Badge variant="secondary" className="font-mono">{agent.version}</Badge>
                    </TableCell>
                    <TableCell className="text-muted-foreground text-sm whitespace-nowrap">
                      {agent.lastKeepAlive ? formatDistanceToNow(new Date(agent.lastKeepAlive), { addSuffix: true }) : 'Never'}
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
}
