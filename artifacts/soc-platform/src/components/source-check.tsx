import {
  getGetAlertSourceCheckQueryKey, useCheckAlertSource, useGetAlertSourceCheck, type SourceCheckSource,
} from "@workspace/api-client-react";
import { useQueryClient } from "@tanstack/react-query";
import { format } from "date-fns";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { useToast } from "@/hooks/use-toast";
import { apiErrorMessage } from "@/lib/api-error";

const NAMES: Record<string, string> = { abuseipdb: "AbuseIPDB", virustotal: "VirusTotal" };

const count = (value: number, one: string, many: string) => `${value.toLocaleString()} ${value === 1 ? one : many}`;

function describe({ source, result }: SourceCheckSource): string {
  if (!result) return "";
  if (source === "abuseipdb") {
    return `Rated ${result.abuseScore ?? 0} out of 100 for abuse. ${count(result.reports ?? 0, "report", "reports")} in 90 days.`;
  }
  const flagged = (result.malicious ?? 0) + (result.suspicious ?? 0);
  if (!flagged) return `None of ${count(result.vendors ?? 0, "vendor", "vendors")} flags it.`;
  return `${count(result.malicious ?? 0, "vendor calls", "vendors call")} it malicious and ${(result.suspicious ?? 0).toLocaleString()} suspicious, out of ${(result.vendors ?? 0).toLocaleString()}.`;
}

function SourceResult({ check }: { check: SourceCheckSource }) {
  const { source, result, checkedAt, error } = check;
  const place = [result?.owner, result?.country].filter(Boolean).join(", ");
  return (
    <li className="space-y-1 text-sm">
      <p className="font-medium">{NAMES[source] ?? source}</p>
      {result && <p>{describe(check)}</p>}
      {place && <p className="text-xs text-muted-foreground [overflow-wrap:anywhere]">{place}</p>}
      {result?.lastReportedAt && <p className="text-xs text-muted-foreground">Last reported {format(new Date(result.lastReportedAt), "MMM d, yyyy")}</p>}
      {checkedAt && <p className="text-xs text-muted-foreground">Checked {format(new Date(checkedAt), "MMM d, HH:mm")}</p>}
      {error && <p className="text-xs text-red-400">{error}</p>}
      {!result && !error && <p className="text-xs text-muted-foreground">Not checked yet</p>}
    </li>
  );
}

/** What other services know about the source address. Hidden when there is nothing to show or to do. */
export function SourceCheckCard({ alertId, canCheck }: { alertId: string; canCheck: boolean }) {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const { data } = useGetAlertSourceCheck(alertId);
  const { mutateAsync: check, isPending } = useCheckAlertSource();
  const shown = data?.sources.filter(({ isSetUp, result }) => isSetUp || result) ?? [];
  if (!data?.canCheck || !shown.length) return null;

  const handleCheck = async () => {
    try {
      queryClient.setQueryData(getGetAlertSourceCheckQueryKey(alertId), await check({ id: alertId }));
    } catch (error) {
      toast({ title: "Could not check the address", description: apiErrorMessage(error), variant: "destructive" });
    }
  };
  return (
    <Card>
      <CardHeader className="pb-3"><CardTitle className="text-sm font-medium">Reputation of {data.ip}</CardTitle></CardHeader>
      <CardContent className="space-y-4">
        <ul className="space-y-3">{shown.map((source) => <SourceResult key={source.source} check={source} />)}</ul>
        {canCheck && shown.some(({ isSetUp }) => isSetUp) && (
          <>
            <Button size="sm" variant="outline" disabled={isPending} onClick={handleCheck}>{isPending ? "Checking…" : "Check address"}</Button>
            <p className="text-xs text-muted-foreground">
              Sends this address to {shown.filter(({ isSetUp }) => isSetUp).map(({ source }) => NAMES[source]).join(" and ")}. Answers are kept for a day. An address without reports is not always harmless.
            </p>
          </>
        )}
      </CardContent>
    </Card>
  );
}
