import { getListReportsQueryKey, useDeleteReport, useGetCurrentUser, useListReports } from "@workspace/api-client-react";
import { useQueryClient } from "@tanstack/react-query";
import { format } from "date-fns";
import { Link } from "wouter";
import { CreateReport } from "@/components/reports/create-report";
import { ReportSchedules } from "@/components/reports/report-schedules";
import { ConfirmDelete } from "@/components/settings/confirm-delete";
import { Card, CardContent } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useToast } from "@/hooks/use-toast";
import { apiErrorMessage } from "@/lib/api-error";
import { canDeleteReports, canScheduleReports } from "@/lib/permissions";
import { formatPeriod, formatReportType } from "@/lib/report-format";

export default function Reports() {
  const { data: me } = useGetCurrentUser();
  const { data: reports, isError } = useListReports();
  const { mutateAsync: remove } = useDeleteReport();
  const { toast } = useToast();
  const queryClient = useQueryClient();

  const handleDelete = async (id: string) => {
    try {
      await remove({ id });
    } catch (error) {
      toast({ title: "Could not delete the report", description: apiErrorMessage(error), variant: "destructive" });
    }
    await queryClient.invalidateQueries({ queryKey: getListReportsQueryKey() });
  };

  if (!me) return null;
  const canDelete = canDeleteReports(me.role);
  return (
    <div className="space-y-6">
      <div className="space-y-1">
        <h1 className="text-3xl font-bold tracking-tight">Reports</h1>
        <p className="text-sm text-muted-foreground">A summary of alerts, incidents and vulnerabilities. A report keeps its figures, even if the data changes later.</p>
      </div>
      {me.role !== "auditor" && <CreateReport />}
      <Card>
        <CardContent className="p-0">
          <Table>
            <TableHeader>
              <TableRow><TableHead>Report</TableHead><TableHead>Period</TableHead><TableHead>Made</TableHead>{canDelete && <TableHead><span className="sr-only">Delete</span></TableHead>}</TableRow>
            </TableHeader>
            <TableBody>
              {reports?.map((report) => {
                const type = formatReportType(report.type);
                const period = formatPeriod(report);
                return (
                  <TableRow key={report.id}>
                    <TableCell><Link href={`/reports/${report.id}`} className="font-medium text-primary hover:underline">{type}<span className="sr-only"> report, {period}</span></Link></TableCell>
                    <TableCell>{period}</TableCell>
                    <TableCell className="text-muted-foreground">{format(new Date(report.createdAt), "MMM d yyyy, HH:mm")}</TableCell>
                    {canDelete && (
                      <TableCell className="text-right">
                        <ConfirmDelete
                          label={`Delete ${type} report, ${period}`} title="Delete this report?" description="It cannot be restored."
                          action="Delete" onConfirm={() => handleDelete(report.id)}
                        />
                      </TableCell>
                    )}
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
          {(isError || reports?.length === 0) && (
            <p className="p-6 text-center text-sm text-muted-foreground">{isError ? "Could not load the reports. Please reload the page." : "No reports yet."}</p>
          )}
        </CardContent>
      </Card>
      {canScheduleReports(me.role) && <ReportSchedules />}
    </div>
  );
}
