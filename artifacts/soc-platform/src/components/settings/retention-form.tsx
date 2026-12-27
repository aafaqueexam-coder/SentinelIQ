import { useState, type ReactNode } from "react";
import { format } from "date-fns";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter,
  AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useToast } from "@/hooks/use-toast";
import { apiErrorMessage } from "@/lib/api-error";

const FOREVER = "forever";
const formatTime = (date: string) => format(new Date(date), "MMM d, HH:mm");
const capitalize = (text: string) => text[0].toUpperCase() + text.slice(1);
const formatPeriod = (days: number) => (days % 365 ? `${days} days` : days === 365 ? "1 year" : `${days / 365} years`);

export interface RetentionSettings {
  /** null keeps everything forever */
  days: number | null;
  nextRunAt: string | null;
  lastRunAt: string | null;
  lastDeletedCount: number | null;
}

interface Props {
  id: string;
  /** What is deleted, such as "alerts". */
  items: string;
  settings: RetentionSettings;
  periods: number[];
  onSave: (days: number | null) => Promise<void>;
  /** Says what would be deleted. The setting can only be saved after onReady. */
  renderPreview: (days: number, onReady: () => void) => ReactNode;
}

function describeSchedule(items: string, { days, nextRunAt, lastRunAt, lastDeletedCount }: RetentionSettings): string {
  const last = lastRunAt ? ` Last time, on ${formatTime(lastRunAt)}: ${(lastDeletedCount ?? 0).toLocaleString()} deleted.` : "";
  if (days === null || !nextRunAt) return `Automatic deletion is off.${last}`;
  return `${capitalize(items)} older than ${formatPeriod(days)} are deleted once a day. Next time: ${formatTime(nextRunAt)}.${last}`;
}

/** Chooses how long one kind of data is kept. Deleting needs a confirmation. */
export function RetentionForm({ id, items, settings, periods: usualPeriods, onSave, renderPreview }: Props) {
  const { toast } = useToast();
  const saved = settings.days === null ? FOREVER : String(settings.days);
  const [choice, setChoice] = useState(saved);
  const [readyChoice, setReadyChoice] = useState<string>();
  const [isSaving, setIsSaving] = useState(false);
  const days = choice === FOREVER ? null : Number(choice);
  // Also lists a period that was set through the API
  const periods = [...new Set([...usualPeriods, ...(settings.days === null ? [] : [settings.days])])].sort((a, b) => a - b);

  const handleSave = async () => {
    setIsSaving(true);
    try {
      await onSave(days);
      toast({ title: days === null ? "Automatic deletion is off" : "Saved. Deletion starts in 24 hours" });
    } catch (error) {
      toast({ title: "Could not save", description: apiErrorMessage(error), variant: "destructive" });
    }
    setIsSaving(false);
  };

  return (
    <div className="space-y-4">
      <p className="text-sm">{describeSchedule(items, settings)}</p>
      <div className="flex flex-wrap items-end gap-3">
        <div className="space-y-2">
          <Label htmlFor={id}>Keep {items} for</Label>
          <Select value={choice} onValueChange={setChoice}>
            <SelectTrigger id={id} className="w-[200px]"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value={FOREVER}>Forever</SelectItem>
              {periods.map((period) => <SelectItem key={period} value={String(period)}>{formatPeriod(period)}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
        {days === null ? (
          <Button onClick={handleSave} disabled={isSaving || choice === saved} aria-label={`Save for ${items}`}>Save</Button>
        ) : (
          <AlertDialog>
            <AlertDialogTrigger asChild>
              <Button disabled={isSaving || choice === saved || readyChoice !== choice} aria-label={`Save for ${items}`}>Save</Button>
            </AlertDialogTrigger>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>Delete {items} older than {formatPeriod(days)}?</AlertDialogTitle>
                <AlertDialogDescription>
                  This starts in 24 hours and repeats every day. What is deleted cannot be restored in SentinelIQ. Until then, you can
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
        <div className="space-y-1 text-sm text-muted-foreground" aria-live="polite">{renderPreview(days, () => setReadyChoice(choice))}</div>
      )}
    </div>
  );
}
