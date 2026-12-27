import {
  getListReportSchedulesQueryKey, useDeleteReportSchedule, useListReportSchedules, useUpdateReportSchedule,
} from "@workspace/api-client-react";
import { useQueryClient } from "@tanstack/react-query";
import { format } from "date-fns";
import { Pencil, Plus } from "lucide-react";
import { formatHour, SCHEDULE_TYPES, ScheduleDialog } from "@/components/reports/schedule-dialog";
import { ConfirmDelete } from "@/components/settings/confirm-delete";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useToast } from "@/hooks/use-toast";
import { apiErrorMessage } from "@/lib/api-error";

const formatTime = (time: string) => format(new Date(time), "MMM d yyyy, HH:mm");

export function ReportSchedules() {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const { data: schedules, isLoading, isError } = useListReportSchedules();
  const { mutateAsync: update } = useUpdateReportSchedule();
  const { mutateAsync: remove } = useDeleteReportSchedule();

  const run = async (action: () => Promise<unknown>, failure: string) => {
    try {
      await action();
    } catch (error) {
      toast({ title: failure, description: apiErrorMessage(error), variant: "destructive" });
    }
    await queryClient.invalidateQueries({ queryKey: getListReportSchedulesQueryKey() });
  };

  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-4 space-y-0">
        <div className="flex-1 basis-60 space-y-1.5">
          <CardTitle className="text-lg">Scheduled reports</CardTitle>
          <CardDescription>Makes reports automatically, and can send them by email.</CardDescription>
        </div>
        <ScheduleDialog><Button size="sm"><Plus className="mr-2 h-4 w-4" />Schedule a report</Button></ScheduleDialog>
      </CardHeader>
      <CardContent>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>When</TableHead><TableHead>Sent to</TableHead><TableHead>Next</TableHead><TableHead>On</TableHead>
              <TableHead><span className="sr-only">Actions</span></TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {!schedules?.length ? (
              <TableRow>
                <TableCell colSpan={5} className="h-24 text-center text-muted-foreground">
                  {isLoading ? "Loading…" : isError ? "Could not load the schedules. Please reload the page." : "No schedules yet."}
                </TableCell>
              </TableRow>
            ) : schedules.map((schedule) => {
              const when = `${SCHEDULE_TYPES[schedule.type]} at ${formatHour(schedule.hour)}`;
              return (
                <TableRow key={schedule.id}>
                  <TableCell>
                    <div className="font-medium">{when}</div>
                    <div className="text-xs text-muted-foreground">{schedule.timeZone}</div>
                  </TableCell>
                  <TableCell className="[overflow-wrap:anywhere]">{schedule.recipients.join(", ") || "Nobody, only shown here"}</TableCell>
                  <TableCell className="text-sm text-muted-foreground">
                    {schedule.enabled ? formatTime(schedule.nextRunAt) : "Turned off"}
                    {schedule.lastError && <p className="mt-1 max-w-[260px] text-xs text-red-400">{schedule.lastError}{schedule.isUnsent && " SentinelIQ will try again."}</p>}
                  </TableCell>
                  <TableCell>
                    <Switch
                      aria-label={when} checked={schedule.enabled}
                      onCheckedChange={(enabled) => run(() => update({ id: schedule.id, data: { enabled } }), "Could not change the schedule")}
                    />
                  </TableCell>
                  <TableCell>
                    <div className="flex items-center justify-end gap-1">
                      <ScheduleDialog schedule={schedule}>
                        <Button variant="ghost" size="icon" aria-label={`Edit ${when}`}><Pencil className="h-4 w-4" /></Button>
                      </ScheduleDialog>
                      <ConfirmDelete
                        label={`Remove ${when}`} title="Remove this schedule?" description="Reports that were already made are kept."
                        onConfirm={() => run(() => remove({ id: schedule.id }), "Could not remove the schedule")}
                      />
                    </div>
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  );
}
