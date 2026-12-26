import { useState } from "react";
import { getGetAuditLogQueryKey, useGetAuditLog, useGetCurrentUser, type GetAuditLogCategory } from "@workspace/api-client-react";
import { keepPreviousData } from "@tanstack/react-query";
import { format } from "date-fns";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { canSeeActivityLog } from "@/lib/permissions";

const PAGE_SIZE = 50;
const ALL = "all";
const CATEGORIES: Record<GetAuditLogCategory, string> = {
  alerts: "Alerts",
  incidents: "Incidents",
  vulnerabilities: "Vulnerabilities",
  people: "People",
  connections: "Wazuh connections",
  settings: "Settings",
  notifications: "Notifications",
  reports: "Reports",
  "rule-tuning": "Rule tuning",
};

function Entries() {
  const [category, setCategory] = useState<GetAuditLogCategory | typeof ALL>(ALL);
  const [page, setPage] = useState(0);
  const params = { limit: PAGE_SIZE, offset: page * PAGE_SIZE, ...(category !== ALL && { category }) };
  const { data: log, isError } = useGetAuditLog(params, {
    query: { queryKey: getGetAuditLogQueryKey(params), placeholderData: keepPreviousData, refetchOnMount: "always" },
  });
  const total = log?.total ?? 0;
  const lastShown = Math.min((page + 1) * PAGE_SIZE, total);

  return (
    <>
      <Select value={category} onValueChange={(value) => { setCategory(value as typeof category); setPage(0); }}>
        <SelectTrigger className="w-[200px]" aria-label="Show"><SelectValue /></SelectTrigger>
        <SelectContent>
          <SelectItem value={ALL}>Everything</SelectItem>
          {Object.entries(CATEGORIES).map(([value, label]) => <SelectItem key={value} value={value}>{label}</SelectItem>)}
        </SelectContent>
      </Select>
      <Card>
        <CardContent className="p-0">
          <Table>
            <TableHeader>
              <TableRow><TableHead>Time</TableHead><TableHead>Who</TableHead><TableHead>What</TableHead></TableRow>
            </TableHeader>
            <TableBody>
              {log?.items.map((entry) => (
                <TableRow key={entry.id}>
                  <TableCell className="whitespace-nowrap align-top text-muted-foreground">{format(new Date(entry.createdAt), "MMM d yyyy, HH:mm:ss")}</TableCell>
                  <TableCell className="align-top">
                    <div className="break-words">{entry.userName}</div>
                    {entry.userEmail && entry.userEmail !== entry.userName && <div className="text-xs text-muted-foreground break-all">{entry.userEmail}</div>}
                    {!entry.userId && <div className="text-xs text-muted-foreground">Automatic</div>}
                  </TableCell>
                  <TableCell className="break-words">{entry.message}</TableCell>
                </TableRow>
              ))}
              {!log?.items.length && (
                <TableRow>
                  <TableCell colSpan={3} className="h-24 text-center text-muted-foreground">
                    {isError ? "Could not load the activity log. Please reload the page." : log ? "Nothing recorded yet." : "Loading…"}
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
          {total > PAGE_SIZE && (
            <div className="flex items-center justify-between border-t border-border p-4 text-sm text-muted-foreground">
              <span>{(page * PAGE_SIZE + 1).toLocaleString()}–{lastShown.toLocaleString()} of {total.toLocaleString()}</span>
              <div className="flex gap-2">
                <Button variant="outline" size="sm" disabled={page === 0} onClick={() => setPage(page - 1)}>Previous</Button>
                <Button variant="outline" size="sm" disabled={lastShown >= total} onClick={() => setPage(page + 1)}>Next</Button>
              </div>
            </div>
          )}
        </CardContent>
      </Card>
    </>
  );
}

export default function ActivityLog() {
  const { data: me } = useGetCurrentUser();
  if (!me) return null;
  return (
    <div className="space-y-6">
      <div className="space-y-1">
        <h1 className="text-3xl font-bold tracking-tight">Activity Log</h1>
        <p className="text-muted-foreground">Who changed what in SentinelIQ. Entries cannot be edited or deleted here.</p>
      </div>
      {canSeeActivityLog(me.role) ? <Entries /> : <p className="text-muted-foreground">Only administrators and auditors can see this.</p>}
    </div>
  );
}
