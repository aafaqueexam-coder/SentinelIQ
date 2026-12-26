import { useState, type FormEvent } from "react";
import { getListReportsQueryKey, useGenerateReport } from "@workspace/api-client-react";
import { useQueryClient } from "@tanstack/react-query";
import { format, subDays, subMonths, subWeeks } from "date-fns";
import { useLocation } from "wouter";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useToast } from "@/hooks/use-toast";
import { apiErrorMessage } from "@/lib/api-error";
import { formatPeriod, REPORT_TYPES, type ReportType } from "@/lib/report-format";

const toDate = (date: Date) => format(date, "yyyy-MM-dd");
/** A date in the last finished day, week or month. */
const findLastFinished = (type: ReportType) =>
  toDate({ daily: subDays, weekly: subWeeks, monthly: subMonths }[type](new Date(), 1));

export function CreateReport() {
  const [type, setType] = useState<ReportType>("weekly");
  const [date, setDate] = useState(() => findLastFinished("weekly"));
  const [, setLocation] = useLocation();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const { mutateAsync: create, isPending } = useGenerateReport();

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    try {
      const report = await create({ data: { type, period: date, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone } });
      void queryClient.invalidateQueries({ queryKey: getListReportsQueryKey() });
      setLocation(`/reports/${report.id}`);
    } catch (error) {
      toast({ title: "Could not create the report", description: apiErrorMessage(error), variant: "destructive" });
    }
  };

  return (
    <form onSubmit={handleSubmit} className="flex flex-wrap items-end gap-3">
      <div className="space-y-2">
        <Label htmlFor="report-type">Report</Label>
        <Select value={type} onValueChange={(value) => { setType(value as ReportType); setDate(findLastFinished(value as ReportType)); }}>
          <SelectTrigger id="report-type" className="w-[140px]"><SelectValue /></SelectTrigger>
          <SelectContent>
            {Object.entries(REPORT_TYPES).map(([value, label]) => <SelectItem key={value} value={value}>{label}</SelectItem>)}
          </SelectContent>
        </Select>
      </div>
      <div className="space-y-2">
        <Label htmlFor="report-date">{type === "daily" ? "Date" : `Any date in the ${type === "weekly" ? "week" : "month"}`}</Label>
        <Input
          id="report-date" type="date" required min="2000-01-01" max={toDate(new Date())} className="w-[200px] [color-scheme:dark]"
          value={date} onChange={(e) => setDate(e.target.value)} aria-describedby="report-period"
        />
      </div>
      <Button type="submit" disabled={isPending || !date}>{isPending ? "Creating…" : "Create report"}</Button>
      <p id="report-period" className="self-center text-sm text-muted-foreground" aria-live="polite">{date && `Covers ${formatPeriod({ type, period: date })}`}</p>
    </form>
  );
}
