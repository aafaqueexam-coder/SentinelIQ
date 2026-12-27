import { useState } from "react";
import {
  useGetLatestRuleTuningJob,
  useGetCurrentUser,
  useListRuleTuningDecisions,
  useTriggerRuleTuningJob,
  type RuleTuningRecommendation,
} from "@workspace/api-client-react";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ACTION_META, RecommendationCard } from "@/components/recommendation-card";
import {
  AlertTriangle,
  Bot,
  Clock,
  Play,
  RefreshCw,
  Shield,
  TrendingUp,
  XCircle,
} from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import { canTuneRules } from "@/lib/permissions";

const FILTERS = { all: "All rules", open: "To decide", approved: "Approved", rejected: "Rejected", keep: "No change needed" };
type Filter = keyof typeof FILTERS;

export default function RuleTuning() {
  const { toast } = useToast();
  const [isRunning, setIsRunning] = useState(false);

  const { data: job, isLoading, error, refetch } = useGetLatestRuleTuningJob();
  const { mutateAsync: triggerJob } = useTriggerRuleTuningJob();
  const { data: me } = useGetCurrentUser();
  const { data: decisions } = useListRuleTuningDecisions();
  const [filter, setFilter] = useState<Filter>("all");
  const canTune = canTuneRules(me?.role);

  const handleRun = async () => {
    setIsRunning(true);
    try {
      await triggerJob();
      await refetch();
      toast({ title: "Analysis complete", description: "Rule tuning recommendations updated." });
    } catch {
      toast({ title: "Job failed", description: "Could not run analysis. Check server logs.", variant: "destructive" });
    } finally {
      setIsRunning(false);
    }
  };

  const recs = job?.recommendations ?? [];
  // A decision counts until another kind of action is recommended
  const findDecision = (rec: RuleTuningRecommendation) =>
    decisions?.find((d) => d.ruleId === rec.ruleId && d.ruleName === rec.ruleName && d.action === rec.action);
  const getState = (rec: RuleTuningRecommendation): Filter => findDecision(rec)?.decision ?? (rec.action === "keep" ? "keep" : "open");
  const shown = recs.filter((rec) => filter === "all" || getState(rec) === filter);
  const actionSummary = recs.reduce<Record<string, number>>((acc, r) => {
    acc[r.action] = (acc[r.action] ?? 0) + 1;
    return acc;
  }, {});

  const highPriority = recs.filter((r) => r.priority === "high").length;
  const needsAction = recs.filter((rec) => getState(rec) === "open").length;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex-1 basis-72">
          <h1 className="text-3xl font-bold tracking-tight">Rule Tuning</h1>
          <p className="text-muted-foreground mt-1">
            AI-powered analysis of alert rules — reduce noise, surface real threats
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={() => refetch()} disabled={isLoading}>
            <RefreshCw className="h-4 w-4 mr-2" />
            Refresh
          </Button>
          {canTune && <Button size="sm" onClick={handleRun} disabled={isRunning}>
            {isRunning ? (
              <><RefreshCw className="h-4 w-4 mr-2 animate-spin" />Analyzing…</>
            ) : (
              <><Play className="h-4 w-4 mr-2" />Run Analysis</>
            )}
          </Button>}
        </div>
      </div>

      {isLoading && (
        <div className="space-y-4">
          {[...Array(3)].map((_, i) => (
            <Card key={i} className="bg-card/50 border-border">
              <CardContent className="p-5">
                <Skeleton className="h-24 w-full" />
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      {!isLoading && error && (
        <Card className="bg-card/50 border-border">
          <CardContent className="p-12 flex flex-col items-center gap-4 text-center">
            <div className="p-4 rounded-full bg-muted/40">
              <Bot className="h-10 w-10 text-muted-foreground" />
            </div>
            <div>
              <p className="font-semibold text-lg">No analysis yet</p>
              <p className="text-muted-foreground text-sm mt-1">
                {canTune ? <>Click <strong>Run Analysis</strong> to analyze the past 30 days of alerts and generate tuning recommendations.</> : "A manager or administrator can start it."}
              </p>
              <p className="text-muted-foreground text-xs mt-2">
                The scheduler also runs this automatically every day at 2 AM.
              </p>
            </div>
            {canTune && <Button onClick={handleRun} disabled={isRunning} className="mt-2">
              {isRunning ? (
                <><RefreshCw className="h-4 w-4 mr-2 animate-spin" />Analyzing…</>
              ) : (
                <><Play className="h-4 w-4 mr-2" />Run Analysis Now</>
              )}
            </Button>}
          </CardContent>
        </Card>
      )}

      {!isLoading && job && (
        <>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
            <Card className="bg-card/50 border-border">
              <CardHeader className="pb-2 flex flex-row items-center justify-between">
                <CardTitle className="text-sm font-medium text-muted-foreground">Alerts Analyzed</CardTitle>
                <Shield className="h-4 w-4 text-primary" />
              </CardHeader>
              <CardContent>
                <div className="text-2xl font-bold">{job.totalAlertsAnalyzed}</div>
                <p className="text-xs text-muted-foreground mt-1">past {job.aggregationWindowDays} days</p>
              </CardContent>
            </Card>

            <Card className="bg-card/50 border-border">
              <CardHeader className="pb-2 flex flex-row items-center justify-between">
                <CardTitle className="text-sm font-medium text-muted-foreground">Rules Evaluated</CardTitle>
                <TrendingUp className="h-4 w-4 text-primary" />
              </CardHeader>
              <CardContent>
                <div className="text-2xl font-bold">{recs.length}</div>
                <p className="text-xs text-muted-foreground mt-1">{needsAction} to decide</p>
              </CardContent>
            </Card>

            <Card className="bg-card/50 border-border">
              <CardHeader className="pb-2 flex flex-row items-center justify-between">
                <CardTitle className="text-sm font-medium text-muted-foreground">High Priority</CardTitle>
                <AlertTriangle className="h-4 w-4 text-red-400" />
              </CardHeader>
              <CardContent>
                <div className="text-2xl font-bold text-red-400">{highPriority}</div>
                <p className="text-xs text-muted-foreground mt-1">immediate action needed</p>
              </CardContent>
            </Card>

            <Card className="bg-card/50 border-border">
              <CardHeader className="pb-2 flex flex-row items-center justify-between">
                <CardTitle className="text-sm font-medium text-muted-foreground">AI Model</CardTitle>
                <Bot className="h-4 w-4 text-primary" />
              </CardHeader>
              <CardContent>
                <div className="text-sm font-bold">{job.aiModelUsed ?? "Rule-based"}</div>
                <p className="text-xs text-muted-foreground mt-1 flex items-center gap-1">
                  <Clock className="h-3 w-3" />
                  {new Date(job.jobRunAt).toLocaleString()}
                </p>
              </CardContent>
            </Card>
          </div>

          {Object.keys(actionSummary).length > 0 && (
            <Card className="bg-card/50 border-border">
              <CardHeader>
                <CardTitle className="text-sm font-medium">Action Summary</CardTitle>
                <CardDescription>Distribution of recommendations across all rules</CardDescription>
              </CardHeader>
              <CardContent>
                <div className="flex flex-wrap gap-3">
                  {Object.entries(actionSummary).map(([action, count]) => {
                    const meta = ACTION_META[action] ?? ACTION_META.keep;
                    const Icon = meta.icon;
                    return (
                      <div key={action} className={`flex items-center gap-2 px-3 py-2 rounded-lg border ${meta.color}`}>
                        <Icon className="h-4 w-4" />
                        <span className="text-sm font-medium">{count}× {meta.label}</span>
                      </div>
                    );
                  })}
                </div>
              </CardContent>
            </Card>
          )}

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-semibold">
                Recommendations
                {job.triggeredBy === "manual" && (
                  <Badge variant="outline" className="ml-2 text-xs text-primary border-primary/30">manual run</Badge>
                )}
              </h2>
              <Select value={filter} onValueChange={(value) => setFilter(value as Filter)}>
                <SelectTrigger className="w-[180px]" aria-label="Show"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {Object.entries(FILTERS).map(([value, label]) => <SelectItem key={value} value={value}>{label}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <p className="text-sm text-muted-foreground">SentinelIQ does not change Wazuh. Make approved changes there yourself.</p>

            {recs.length === 0 ? (
              <Card className="bg-card/50 border-border">
                <CardContent className="p-8 text-center">
                  <XCircle className="h-8 w-8 text-muted-foreground mx-auto mb-2" />
                  <p className="text-muted-foreground">No recommendations generated — not enough alert data yet.</p>
                </CardContent>
              </Card>
            ) : (
              <div className="space-y-3">
                {shown.length === 0 && <p className="py-8 text-center text-sm text-muted-foreground">No rules here.</p>}
                {[...shown]
                  .sort((a, b) => {
                    const pOrder = { high: 0, medium: 1, low: 2 };
                    return (pOrder[a.priority as keyof typeof pOrder] ?? 2) - (pOrder[b.priority as keyof typeof pOrder] ?? 2);
                  })
                  .map((rec, i) => (
                    <RecommendationCard key={`${rec.ruleId}-${i}`} rec={rec} decision={findDecision(rec)} canDecide={canTune} />
                  ))}
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}
