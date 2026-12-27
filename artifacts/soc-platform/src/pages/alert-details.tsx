import type { ReactNode } from "react";
import {
  getGetAlertQueryKey, getGetIncidentQueryKey, getListAlertsQueryKey, useGetAlert, useGetCurrentUser, useUpdateAlert,
  type Alert, type AlertUpdate,
} from "@workspace/api-client-react";
import { useQueryClient, type QueryKey } from "@tanstack/react-query";
import { format } from "date-fns";
import { ArrowLeft } from "lucide-react";
import { Link, useParams, useSearch } from "wouter";
import { SourceCheckCard } from "@/components/source-check";
import { AlertAnalysisSection } from "@/components/alert-analysis";
import { AlertStatusBadge, SeverityBadge } from "@/components/alert-badges";
import { AlertIncidentCard } from "@/components/alert-incident-card";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/hooks/use-toast";
import { apiErrorMessage } from "@/lib/api-error";

/** A false positive is a resolved alert that also counts as noise in rule tuning. */
const STATUS_CHOICES: Record<string, { label: string; update: AlertUpdate }> = {
  new: { label: "New", update: { status: "new", falsePositive: false } },
  acknowledged: { label: "Acknowledged", update: { status: "acknowledged", falsePositive: false } },
  resolved: { label: "Resolved", update: { status: "resolved", falsePositive: false } },
  falsePositive: { label: "False positive", update: { status: "resolved", falsePositive: true } },
};

function Detail({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="mt-0.5 text-sm break-words">{children || "—"}</dd>
    </div>
  );
}

function AlertContent({ alert, queryKey }: { alert: Alert; queryKey: QueryKey }) {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const { data: currentUser } = useGetCurrentUser();
  const { mutateAsync: updateAlert, isPending: isSaving } = useUpdateAlert();
  const canEdit = !!currentUser && currentUser.role !== "auditor";

  const refresh = (incidentIds: (string | null | undefined)[] = []) => Promise.all([
    queryClient.invalidateQueries({ queryKey }),
    queryClient.invalidateQueries({ queryKey: getListAlertsQueryKey() }),
    queryClient.invalidateQueries({ queryKey: ["incidents"] }),
    ...incidentIds.map((id) => id && queryClient.invalidateQueries({ queryKey: getGetIncidentQueryKey(id) })),
  ]);

  const save = async (data: AlertUpdate, message: string) => {
    try {
      const updated = await updateAlert({ id: alert.id, data });
      queryClient.setQueryData(queryKey, updated);
      toast({ title: message });
      await refresh([alert.incidentId, updated.incidentId]);
    } catch (error) {
      toast({ title: "Could not update the alert", description: apiErrorMessage(error), variant: "destructive" });
    }
  };

  const mitre = [alert.mitreTechniqueId, alert.mitreTechnique].filter(Boolean).join(" · ");

  return (
    <>
      <div className="space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <SeverityBadge severity={alert.severity} />
          <AlertStatusBadge alert={alert} />
        </div>
        <h1 className="text-2xl font-bold tracking-tight break-words">{alert.description}</h1>
      </div>
      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_300px]">
        <div className="space-y-6 min-w-0">
          <Card>
            <CardHeader className="pb-3"><CardTitle className="text-sm font-medium">Details</CardTitle></CardHeader>
            <CardContent>
              <dl className="grid gap-4 sm:grid-cols-2">
                <Detail label="Time">{format(new Date(alert.timestamp), "MMM d, yyyy HH:mm:ss")}</Detail>
                <Detail label="Wazuh rule">{alert.ruleId} (level {alert.ruleLevel ?? 0} of 15)</Detail>
                <Detail label="Computer">{[alert.agentName, alert.agentIp].filter(Boolean).join(" · ")}</Detail>
                <Detail label="Source IP address">{alert.sourceIp}</Detail>
                <Detail label="MITRE technique">{mitre}</Detail>
                <Detail label="MITRE tactic">{alert.mitreTactic}</Detail>
              </dl>
            </CardContent>
          </Card>
          <Card>
            <CardHeader className="pb-3"><CardTitle className="text-sm font-medium">Original log</CardTitle></CardHeader>
            <CardContent>
              {alert.rawLog ? (
                <pre className="max-h-80 overflow-auto rounded-md bg-muted/40 p-3 text-xs whitespace-pre-wrap break-all">{alert.rawLog}</pre>
              ) : (
                <p className="text-sm text-muted-foreground">Wazuh did not include a log line.</p>
              )}
            </CardContent>
          </Card>
          <AlertAnalysisSection alertId={alert.id} canGenerate={canEdit} />
        </div>
        <div className="space-y-6">
          <Card>
            <CardHeader className="pb-3"><CardTitle id="alert-status-title" className="text-sm font-medium">Status</CardTitle></CardHeader>
            <CardContent>
              {canEdit ? (
                <Select
                  value={alert.falsePositive ? "falsePositive" : alert.status}
                  onValueChange={(choice) => save(STATUS_CHOICES[choice].update, `Marked as ${STATUS_CHOICES[choice].label.toLowerCase()}`)}
                  disabled={isSaving}
                >
                  <SelectTrigger aria-labelledby="alert-status-title"><SelectValue placeholder={alert.status} /></SelectTrigger>
                  <SelectContent>
                    {Object.entries(STATUS_CHOICES).map(([choice, { label }]) => <SelectItem key={choice} value={choice}>{label}</SelectItem>)}
                  </SelectContent>
                </Select>
              ) : (
                <p className="text-sm text-muted-foreground">Your role can view alerts but not change them.</p>
              )}
            </CardContent>
          </Card>
          <SourceCheckCard alertId={alert.id} canCheck={canEdit} />
          <AlertIncidentCard
            alert={alert} canEdit={canEdit} isSaving={isSaving}
            onChange={(incidentId) => save({ incidentId }, incidentId ? "Added to the incident" : "Removed from the incident")}
            onCreated={() => {
              toast({ title: "Incident created" });
              void refresh();
            }}
          />
        </div>
      </div>
    </>
  );
}

export default function AlertDetails() {
  const { id = "" } = useParams<{ id: string }>();
  // The list passes its filters along, so going back shows the same alerts
  const listSearch = useSearch();
  // The id comes from the address and can be encoded differently than alert.id, so updates must use this key
  const queryKey = getGetAlertQueryKey(id);
  const { data: alert, isLoading, error } = useGetAlert(id, { query: { queryKey } });
  const isMissing = (error as { status?: number } | null)?.status === 404;

  return (
    <div className="space-y-6">
      <Link href={listSearch ? `/alerts?${listSearch}` : "/alerts"} className="inline-flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="h-4 w-4" />Back to alerts
      </Link>
      {isLoading ? (
        <div className="space-y-4"><Skeleton className="h-8 w-2/3" /><Skeleton className="h-48 w-full" /></div>
      ) : alert ? (
        <AlertContent alert={alert} queryKey={queryKey} />
      ) : (
        <p className="text-muted-foreground">{isMissing ? "This alert does not exist." : "Could not load the alert. Please reload the page."}</p>
      )}
    </div>
  );
}
