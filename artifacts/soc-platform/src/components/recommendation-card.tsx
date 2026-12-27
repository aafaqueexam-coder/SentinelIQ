import type { RuleTuningDecision, RuleTuningRecommendation } from "@workspace/api-client-react";
import { AlertTriangle, CheckCircle2, TrendingDown, VolumeX, Wrench } from "lucide-react";
import { RecommendationDecision } from "@/components/recommendation-decision";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { Separator } from "@/components/ui/separator";

export const ACTION_META: Record<string, { label: string; color: string; icon: React.ElementType }> = {
  suppress:        { label: "Suppress",          color: "bg-red-500/10 text-red-400 border-red-500/20",     icon: VolumeX },
  raise_threshold: { label: "Raise Threshold",   color: "bg-orange-500/10 text-orange-400 border-orange-500/20", icon: TrendingDown },
  tune_frequency:  { label: "Tune Frequency",    color: "bg-yellow-500/10 text-yellow-400 border-yellow-500/20", icon: Wrench },
  investigate_fp:  { label: "Investigate FP",    color: "bg-purple-500/10 text-purple-400 border-purple-500/20", icon: AlertTriangle },
  keep:            { label: "Well Calibrated",   color: "bg-green-500/10 text-green-400 border-green-500/20",   icon: CheckCircle2 },
};

const PRIORITY_COLOR: Record<string, string> = {
  high:   "bg-red-500/15 text-red-400 border-red-500/30",
  medium: "bg-yellow-500/15 text-yellow-400 border-yellow-500/30",
  low:    "bg-slate-500/15 text-slate-400 border-slate-500/30",
};

function MetricPill({ label, value }: { label: string; value: string | number }) {
  return (
    <div className="flex flex-col gap-0.5 min-w-[80px]">
      <span className="text-[10px] text-muted-foreground uppercase tracking-wider">{label}</span>
      <span className="text-sm font-semibold text-foreground">{value}</span>
    </div>
  );
}

export function RecommendationCard({ rec, decision, canDecide }: { rec: RuleTuningRecommendation; decision?: RuleTuningDecision; canDecide: boolean }) {
  const meta = ACTION_META[rec.action] ?? ACTION_META.keep;
  const Icon = meta.icon;
  const fpPct = ((rec.metrics?.falsePositiveRatio ?? 0) * 100).toFixed(0);
  const avgHrs = rec.metrics?.avgResolutionHours != null
    ? `${rec.metrics.avgResolutionHours}h`
    : "—";

  return (
    <Card className="bg-card/50 border-border">
      <CardContent className="p-5 space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-3 min-w-0">
            <div className={`mt-0.5 p-1.5 rounded-md border ${meta.color}`}>
              <Icon className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <p className="font-semibold text-foreground truncate">{rec.ruleName}</p>
              <p className="text-xs text-muted-foreground font-mono">Rule {rec.ruleId}</p>
            </div>
          </div>
          <div className="flex items-center gap-2 flex-shrink-0">
            <Badge variant="outline" className={`text-xs ${PRIORITY_COLOR[rec.priority]}`}>
              {rec.priority}
            </Badge>
            <Badge variant="outline" className={`text-xs ${meta.color}`}>
              {meta.label}
            </Badge>
          </div>
        </div>

        <div className="flex flex-wrap gap-4 py-3 px-4 rounded-lg bg-background/60 border border-border/50">
          <MetricPill label="Total Alerts" value={rec.metrics?.totalAlerts ?? 0} />
          <MetricPill label="Alerts/Day" value={rec.metrics?.alertsPerDay?.toFixed(1) ?? "—"} />
          <MetricPill label="False Positive %" value={`${fpPct}%`} />
          <MetricPill label="Avg Resolution" value={avgHrs} />
          <MetricPill label="Unique IPs" value={rec.metrics?.uniqueSourceIps ?? 0} />
          <MetricPill label="Agents Hit" value={rec.metrics?.uniqueAgents ?? 0} />
        </div>

        <div className="space-y-2">
          <div>
            <p className="text-xs font-medium text-muted-foreground mb-1">Finding</p>
            <p className="text-sm text-foreground/90 leading-relaxed">{rec.reason}</p>
          </div>
          <Separator className="bg-border/50" />
          <div>
            <p className="text-xs font-medium text-muted-foreground mb-1 flex items-center gap-1">
              <Wrench className="h-3 w-3" /> Suggested Change
            </p>
            <p className="text-sm text-primary/90 leading-relaxed">{rec.suggestedChange}</p>
          </div>
        </div>
        {(decision || (canDecide && rec.action !== "keep")) && <RecommendationDecision rec={rec} decision={decision} canDecide={canDecide} />}
      </CardContent>
    </Card>
  );
}
