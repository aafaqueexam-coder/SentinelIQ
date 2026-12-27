import { useState, type FormEvent, type ReactNode } from "react";
import {
  getListReportSchedulesQueryKey, useCreateReportSchedule, useGetEmailStatus, useUpdateReportSchedule, type ReportSchedule,
} from "@workspace/api-client-react";
import { useQueryClient } from "@tanstack/react-query";
import { EmailRecipients, splitAddresses } from "@/components/email-recipients";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useToast } from "@/hooks/use-toast";
import { apiErrorMessage } from "@/lib/api-error";
import type { ReportType } from "@/lib/report-format";

export const SCHEDULE_TYPES: Record<ReportType, string> = { daily: "Every day", weekly: "Every Monday", monthly: "On the first of the month" };
export const formatHour = (hour: number) => `${String(hour).padStart(2, "0")}:00`;

const toFormValues = (schedule?: ReportSchedule) => ({
  type: schedule?.type ?? ("weekly" as ReportType), hour: schedule?.hour ?? 7, recipients: schedule?.recipients.join("\n") ?? "",
});

/** Adds a schedule, or edits the given one. */
export function ScheduleDialog({ schedule, children }: { schedule?: ReportSchedule; children: ReactNode }) {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const { data: email } = useGetEmailStatus();
  const create = useCreateReportSchedule();
  const update = useUpdateReportSchedule();
  const [open, setOpen] = useState(false);
  const [values, setValues] = useState(() => toFormValues(schedule));
  const change = (changes: Partial<typeof values>) => setValues((current) => ({ ...current, ...changes }));
  const timeZone = schedule?.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;

  const handleOpenChange = (nextOpen: boolean) => {
    setValues(toFormValues(schedule));
    setOpen(nextOpen);
  };
  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    const { type, hour } = values;
    const recipients = splitAddresses(values.recipients);
    try {
      if (schedule) await update.mutateAsync({ id: schedule.id, data: { hour, recipients } });
      else await create.mutateAsync({ data: { type, hour, timeZone, recipients } });
      setOpen(false);
      toast({ title: "Schedule saved" });
      await queryClient.invalidateQueries({ queryKey: getListReportSchedulesQueryKey() });
    } catch (error) {
      toast({ title: "Could not save the schedule", description: apiErrorMessage(error), variant: "destructive" });
    }
  };

  const isSaving = create.isPending || update.isPending;
  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogTrigger asChild>{children}</DialogTrigger>
      <DialogContent className="max-h-[90vh] overflow-y-auto">
        <form onSubmit={handleSubmit} className="space-y-4">
          <DialogHeader>
            <DialogTitle>{schedule ? "Edit schedule" : "Schedule a report"}</DialogTitle>
            <DialogDescription>
              The report covers the last finished day, week or month. It contains computer names, IP addresses and incident titles.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label htmlFor="schedule-type">When</Label>
            <Select value={values.type} onValueChange={(type) => change({ type: type as ReportType })} disabled={!!schedule}>
              <SelectTrigger id="schedule-type"><SelectValue /></SelectTrigger>
              <SelectContent>
                {Object.entries(SCHEDULE_TYPES).map(([value, label]) => <SelectItem key={value} value={value}>{label}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-2">
            <Label htmlFor="schedule-hour">Time ({timeZone})</Label>
            <Select value={String(values.hour)} onValueChange={(hour) => change({ hour: Number(hour) })}>
              <SelectTrigger id="schedule-hour"><SelectValue /></SelectTrigger>
              <SelectContent>
                {Array.from({ length: 24 }, (_, hour) => <SelectItem key={hour} value={String(hour)}>{formatHour(hour)}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <EmailRecipients id="schedule-recipients" isSetUp={email?.isSetUp} value={values.recipients} onChange={(recipients) => change({ recipients })} />
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => handleOpenChange(false)}>Cancel</Button>
            <Button type="submit" disabled={isSaving}>{isSaving ? "Saving…" : "Save"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
