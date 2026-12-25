import { useListAlerts, getListAlertsQueryKey } from "@workspace/api-client-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { AlertStatusBadge, SeverityBadge } from "@/components/alert-badges";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { format } from "date-fns";
import { keepPreviousData } from "@tanstack/react-query";
import { Link, useLocation, useSearch, useSearchParams } from "wouter";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

const PAGE_SIZE = 50;

export default function Alerts() {
  // Kept in the address, so the view survives opening an alert and coming back
  const [searchParams, setSearchParams] = useSearchParams();
  const search = useSearch();
  const [, setLocation] = useLocation();
  const severityFilter = searchParams.get("severity") ?? "all";
  const statusFilter = searchParams.get("status") ?? "all";
  const page = Math.max(0, Math.floor(Number(searchParams.get("page"))) || 0);

  const changeView = (changes: Record<string, string>) => {
    setSearchParams((current) => {
      const next = new URLSearchParams(current);
      for (const [name, value] of Object.entries(changes)) {
        if (value === "all" || value === "0") next.delete(name);
        else next.set(name, value);
      }
      return next;
    });
  };
  const detailsUrl = (id: string) => `/alerts/${encodeURIComponent(id)}${search ? `?${search}` : ""}`;

  const queryParams: any = { limit: PAGE_SIZE, offset: page * PAGE_SIZE };
  if (severityFilter !== "all") queryParams.severity = severityFilter;
  if (statusFilter !== "all") queryParams.status = statusFilter;

  const { data: alertList, isLoading } = useListAlerts(queryParams, {
    query: { queryKey: getListAlertsQueryKey(queryParams), placeholderData: keepPreviousData },
  });
  const total = alertList?.total ?? 0;
  const firstShown = page * PAGE_SIZE + 1;
  const lastShown = Math.min((page + 1) * PAGE_SIZE, total);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
        <h1 className="text-3xl font-bold tracking-tight text-foreground">Alert Management</h1>
        <div className="flex gap-2">
          <Select value={severityFilter} onValueChange={(severity) => changeView({ severity, page: "0" })}>
            <SelectTrigger className="w-[150px]">
              <SelectValue placeholder="Severity" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Severities</SelectItem>
              <SelectItem value="critical">Critical</SelectItem>
              <SelectItem value="high">High</SelectItem>
              <SelectItem value="medium">Medium</SelectItem>
              <SelectItem value="low">Low</SelectItem>
            </SelectContent>
          </Select>
          <Select value={statusFilter} onValueChange={(status) => changeView({ status, page: "0" })}>
            <SelectTrigger className="w-[150px]">
              <SelectValue placeholder="Status" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Statuses</SelectItem>
              <SelectItem value="new">New</SelectItem>
              <SelectItem value="acknowledged">Acknowledged</SelectItem>
              <SelectItem value="resolved">Resolved</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </div>

      <Card className="border-border bg-card">
        <CardHeader className="border-b border-border py-4">
          <CardTitle className="text-lg">Recent Alerts</CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          <Table>
            <TableHeader>
              <TableRow className="border-border hover:bg-transparent">
                <TableHead>Time</TableHead>
                <TableHead>Severity</TableHead>
                <TableHead>Rule</TableHead>
                <TableHead>Agent</TableHead>
                <TableHead>Status</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {isLoading ? (
                Array.from({ length: 5 }).map((_, i) => (
                  <TableRow key={i} className="border-border">
                    <TableCell><Skeleton className="h-4 w-24" /></TableCell>
                    <TableCell><Skeleton className="h-6 w-20" /></TableCell>
                    <TableCell><Skeleton className="h-4 w-64" /></TableCell>
                    <TableCell><Skeleton className="h-4 w-32" /></TableCell>
                    <TableCell><Skeleton className="h-6 w-24" /></TableCell>
                  </TableRow>
                ))
              ) : alertList?.items?.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={5} className="h-24 text-center text-muted-foreground">
                    No alerts found. An administrator can connect Wazuh under Settings.
                  </TableCell>
                </TableRow>
              ) : (
                alertList?.items?.map((alert) => (
                  <TableRow key={alert.id} className="border-border hover:bg-accent/50 cursor-pointer" onClick={() => setLocation(detailsUrl(alert.id))}>
                    <TableCell className="text-muted-foreground whitespace-nowrap">
                      {format(new Date(alert.timestamp), "MMM d, HH:mm:ss")}
                    </TableCell>
                    <TableCell><SeverityBadge severity={alert.severity} /></TableCell>
                    <TableCell className="font-medium max-w-[400px] truncate" title={alert.ruleName}>
                      <Link href={detailsUrl(alert.id)} className="hover:underline" onClick={(e) => e.stopPropagation()}>{alert.ruleName}</Link>
                    </TableCell>
                    <TableCell>
                      <div className="flex flex-col">
                        <span className="text-sm">{alert.agentName}</span>
                        {alert.agentIp && <span className="text-xs text-muted-foreground">{alert.agentIp}</span>}
                      </div>
                    </TableCell>
                    <TableCell><AlertStatusBadge alert={alert} /></TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
          {total > PAGE_SIZE && (
            <div className="flex items-center justify-between border-t border-border p-4 text-sm text-muted-foreground">
              <span>{firstShown.toLocaleString()}–{lastShown.toLocaleString()} of {total.toLocaleString()}</span>
              <div className="flex gap-2">
                <Button variant="outline" size="sm" disabled={page === 0} onClick={() => changeView({ page: String(page - 1) })}>Previous</Button>
                <Button variant="outline" size="sm" disabled={lastShown >= total} onClick={() => changeView({ page: String(page + 1) })}>Next</Button>
              </div>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
