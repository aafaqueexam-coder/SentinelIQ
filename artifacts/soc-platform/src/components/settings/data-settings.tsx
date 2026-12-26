import { useState } from "react";
import {
  getGetAlertRetentionPreviewQueryKey, getGetAlertRetentionQueryKey, useGetAlertRetention, useGetAlertRetentionPreview,
  useUpdateAlertRetention, type AlertRetention,
} from "@workspace/api-client-react";
import { useQueryClient } from "@tanstack/react-query";
import { format } from "date-fns";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter,
  AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useToast } from "@/hooks/use-toast";
import { apiErrorMessage } from "@/lib/api-error";

const FOREVER = "forever";
const PERIODS = [30, 90, 180, 365];
const formatTime = (date: string) => format(new Date(date), "MMM d, HH:mm");
const formatCount = (count: number) => `${count.toLocaleString()} ${count === 1 ? "alert" : "alerts"}`;

function describeSchedule({ alertDays, nextRunAt, lastRunAt, lastDeletedCount }: AlertRetention): string {
  const last = lastRunAt ? ` Last time, on ${formatTime(lastRunAt)}, ${formatCount(lastDeletedCount ?? 0)} deleted.` : "";
  if (alertDays === null || !nextRunAt) return `Automatic deletion is off.${last}`;
  return `Alerts older than ${alertDays} days are deleted once a day. Next time: ${formatTime(nextRunAt)}.${last}`;
}

function RetentionForm({ settings }: { settings: AlertRetention }) {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const { mutateAsync: save, isPending } = useUpdateAlertRetention();
  const saved = settings.alertDays === null ? FOREVER : String(settings.alertDays);
  const [choice, setChoice] = useState(saved);
  const days = choice === FOREVER ? null : Number(choice);
  const params = { days: days ?? 0 };
  const { data: preview, isError } = useGetAlertRetentionPreview(params, {
    query: { queryKey: getGetAlertRetentionPreviewQueryKey(params), enabled: days !== null },
  });
  // Also lists a period that was set through the API
  const periods = [...new Set([...PERIODS, ...(settings.alertDays === null ? [] : [settings.alertDays])])].sort((a, b) => a - b);

  const handleSave = async () => {
    try {
      const updated = await save({ data: { alertDays: days } });
      queryClient.setQueryData(getGetAlertRetentionQueryKey(), updated);
      toast({ title: days === null ? "Automatic deletion is off" : "Saved. Deletion starts in 24 hours" });
    } catch (error) {
      toast({ title: "Could not save", description: apiErrorMessage(error), variant: "destructive" });
    }
  };

  return (
    <div className="space-y-4">
      <p className="text-sm">{describeSchedule(settings)}</p>
      <div className="flex flex-wrap items-end gap-3">
        <div className="space-y-2">
          <Label htmlFor="alert-days">Keep alerts for</Label>
          <Select value={choice} onValueChange={setChoice}>
            <SelectTrigger id="alert-days" className="w-[200px]"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value={FOREVER}>Forever</SelectItem>
              {periods.map((period) => (
                <SelectItem key={period} value={String(period)}>{period === 365 ? "1 year" : `${period} days`}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        {days === null ? (
          <Button onClick={handleSave} disabled={isPending || choice === saved}>Save</Button>
        ) : (
          <AlertDialog>
            <AlertDialogTrigger asChild>
              <Button disabled={isPending || choice === saved || !preview}>Save</Button>
            </AlertDialogTrigger>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>Delete alerts older than {days} days?</AlertDialogTitle>
                <AlertDialogDescription>
                  This starts in 24 hours and repeats every day. Deleted alerts cannot be restored in SentinelIQ. Until then, you can
                  still switch back to "Forever".
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>Cancel</AlertDialogCancel>
                <AlertDialogAction onClick={handleSave}>Turn on deletion</AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        )}
      </div>
      {days !== null && (
        <div className="space-y-1 text-sm text-muted-foreground" aria-live="polite">
          {preview ? (
            <>
              <p>{formatCount(preview.deleted)} would be deleted today. {formatCount(preview.keptForIncidents)} of that age would be kept because of an incident.</p>
              {preview.unresolvedSerious > 0 && (
                <p className="text-yellow-500">
                  {formatCount(preview.unresolvedSerious)} of those to be deleted {preview.unresolvedSerious === 1 ? "is" : "are"} critical or high and
                  not resolved. Deleting them can raise the security score.
                </p>
              )}
            </>
          ) : <p>{isError ? "Could not count the alerts. Please reload the page." : "Counting alerts…"}</p>}
        </div>
      )}
    </div>
  );
}

export function DataSettings() {
  const { data: settings, isError } = useGetAlertRetention();
  return (
    <Card>
      <CardHeader>
        <CardTitle>Old alerts</CardTitle>
        <CardDescription>
          SentinelIQ keeps its own copy of each alert, which makes the database grow. Deleting old copies does not change anything
          in Wazuh. Alerts linked to an incident are always kept.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {settings ? <RetentionForm settings={settings} />
          : <p className="text-sm text-muted-foreground">{isError ? "Could not load this setting. Please reload the page." : "Loading…"}</p>}
      </CardContent>
    </Card>
  );
}
