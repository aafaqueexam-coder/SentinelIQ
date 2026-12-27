import { useState } from "react";
import {
  useGetMitreHeatmap,
  useGetCurrentUser,
  useGetMitreTechniqueAnalysis,
  useGenerateMitreTechniqueAnalysis,
} from "@workspace/api-client-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Separator } from "@/components/ui/separator";
import { AiAnalysisPanel, AiList } from "@/components/ai-analysis-panel";
import { Crosshair, X, Shield } from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import { apiErrorMessage } from "@/lib/api-error";

const TACTIC_ORDER = [
  "Reconnaissance", "Resource Development",
  "Initial Access", "Execution", "Persistence", "Privilege Escalation",
  "Defense Evasion", "Credential Access", "Discovery", "Lateral Movement",
  "Collection", "Exfiltration", "Command and Control", "Impact",
];

const SEVERITY_BG: Record<string, string> = {
  critical: "bg-red-500/80 border-red-400/60",
  high:     "bg-orange-500/70 border-orange-400/60",
  medium:   "bg-yellow-500/60 border-yellow-400/50",
  low:      "bg-blue-500/40 border-blue-400/40",
};

function heatColor(count: number): string {
  if (count === 0) return "bg-muted/20 border-border/30 text-muted-foreground/40";
  if (count >= 20) return "bg-red-500/70 border-red-400/60 text-white";
  if (count >= 10) return "bg-orange-500/60 border-orange-400/50 text-white";
  if (count >= 5)  return "bg-yellow-500/50 border-yellow-400/40 text-foreground";
  return "bg-blue-500/40 border-blue-400/40 text-white";
}

function TechniquePanel({ technique, onClose }: { technique: any; onClose: () => void }) {
  const { toast } = useToast();
  const { data: analysis, isLoading, refetch } = useGetMitreTechniqueAnalysis(technique.techniqueId);
  const { data: currentUser } = useGetCurrentUser();
  const canGenerate = !!currentUser && currentUser.role !== "auditor";
  const { mutateAsync: generate, isPending: isGenerating } = useGenerateMitreTechniqueAnalysis();

  const handleGenerate = async () => {
    try {
      await generate({ techniqueId: technique.techniqueId });
      await refetch();
    } catch (error) {
      toast({ title: "Analysis failed", description: apiErrorMessage(error), variant: "destructive" });
    }
  };

  return (
    <div className="w-full xl:w-[400px] flex-shrink-0 flex flex-col border-border xl:border-l overflow-hidden">
      <div className="flex items-center justify-between px-5 py-3 border-b border-border bg-card/20">
        <div className="flex items-center gap-2 min-w-0">
          <Crosshair className="h-4 w-4 text-primary flex-shrink-0" />
          <span className="text-xs font-mono text-primary font-medium">{technique.techniqueId}</span>
          <Badge className={`text-[10px] ml-1 ${heatColor(technique.alertCount)}`}>{technique.alertCount} alerts</Badge>
        </div>
        <Button variant="ghost" size="icon" className="h-7 w-7 flex-shrink-0" aria-label="Close details" onClick={onClose}>
          <X className="h-4 w-4" />
        </Button>
      </div>

      <div className="flex-1 overflow-y-auto p-5 space-y-4">
        <div>
          <h3 className="font-semibold text-base leading-tight">{technique.techniqueName}</h3>
          <p className="text-xs text-muted-foreground mt-1">{technique.tacticName}</p>
        </div>

        <Separator className="bg-border/50" />

        <AiAnalysisPanel
          analysis={analysis}
          isLoading={isLoading}
          error={false}
          onGenerate={canGenerate ? handleGenerate : undefined}
          isGenerating={isGenerating}
          label="Threat Intelligence"
        >
          {(d) => (
            <div className="space-y-4">
              {!analysis?.aiModelUsed && <p className="text-xs text-muted-foreground">General guidance. No AI was used.</p>}
              {d.narrative && (
                <div className="p-3 rounded-lg bg-primary/5 border border-primary/20">
                  <p className="text-xs text-foreground/90 leading-relaxed">{d.narrative}</p>
                </div>
              )}

              {d.attackerMotivation && (
                <div>
                  <p className="text-xs font-medium text-muted-foreground mb-1">Attacker Motivation</p>
                  <p className="text-xs text-foreground/90 leading-relaxed">{d.attackerMotivation}</p>
                </div>
              )}

              <Separator className="bg-border/40" />

              <AiList label="Mitigations" items={d.mitigations} />
              <AiList label="Detection / Hunting Ideas" items={d.huntingQueries} />
              {d.relatedTechniques?.length > 0 && <AiList label="Related Techniques" items={d.relatedTechniques} />}
            </div>
          )}
        </AiAnalysisPanel>
      </div>
    </div>
  );
}

export default function Mitre() {
  const [selectedTechnique, setSelectedTechnique] = useState<any | null>(null);
  const { data: heatmap, isLoading: heatmapLoading, isError } = useGetMitreHeatmap();

  const techniquesSeen = new Set(heatmap?.map((cell) => cell.techniqueId)).size;
  // Tactics missing from the usual order come last
  const tactics = [...new Set([...TACTIC_ORDER, ...(heatmap ?? []).map((cell) => cell.tacticName)])];
  const byTactic = tactics.reduce<Record<string, any[]>>((acc, tactic) => {
    acc[tactic] = (heatmap ?? []).filter((r: any) => r.tacticName === tactic);
    return acc;
  }, {});

  const activeTactics = tactics.filter(t => byTactic[t]?.length > 0);

  return (
    <div className="flex -m-4 h-[calc(100%+2rem)] md:-m-6 md:h-[calc(100%+3rem)]">
      <div className={`min-w-0 flex-1 flex-col overflow-hidden ${selectedTechnique ? "hidden xl:flex" : "flex"}`}>
        <div className="px-4 md:px-6 py-4 border-b border-border flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold tracking-tight">MITRE ATT&CK</h1>
            <p className="text-sm text-muted-foreground mt-1">
              What your collected alerts match. Each alert counts once, under its first technique.
            </p>
          </div>
          {heatmap && (
            <div className="flex items-center gap-4 text-sm">
              <div className="text-center">
                <div className="text-xl font-bold">{techniquesSeen}</div>
                <div className="text-xs text-muted-foreground">Techniques seen</div>
              </div>
              <div className="text-center">
                <div className="text-xl font-bold">{activeTactics.length}</div>
                <div className="text-xs text-muted-foreground">Tactics seen</div>
              </div>
            </div>
          )}
        </div>

        <div className="flex-1 overflow-auto p-4 md:p-6">
          {heatmapLoading ? (
            <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
              {Array.from({ length: 8 }).map((_, i) => <Skeleton key={i} className="h-48 w-full" />)}
            </div>
          ) : (
            <div className="space-y-6">
              <div className="flex flex-wrap gap-3 text-xs text-muted-foreground items-center">
                <span>Frequency:</span>
                {[
                  { label: "0", cls: "bg-muted/20 border-border/30" },
                  { label: "1–4", cls: "bg-blue-500/40 border-blue-400/40" },
                  { label: "5–9", cls: "bg-yellow-500/50 border-yellow-400/40" },
                  { label: "10–19", cls: "bg-orange-500/60 border-orange-400/50" },
                  { label: "20+", cls: "bg-red-500/70 border-red-400/60" },
                ].map(({ label, cls }) => (
                  <span key={label} className="flex items-center gap-1.5">
                    <span className={`inline-block w-3 h-3 rounded-sm border ${cls}`} />
                    {label}
                  </span>
                ))}
              </div>

              <div className="grid gap-4" style={{ gridTemplateColumns: `repeat(${Math.min(activeTactics.length, 6)}, minmax(130px, 1fr))` }}>
                {activeTactics.map((tactic) => (
                  <div key={tactic} className="space-y-2">
                    <div className="text-[11px] font-semibold text-muted-foreground uppercase tracking-wider truncate border-b border-border pb-1.5">
                      {tactic}
                    </div>
                    <div className="space-y-1.5">
                      {byTactic[tactic].map((tech: any) => (
                        <button
                          key={tech.techniqueId}
                          onClick={() => setSelectedTechnique(selectedTechnique?.techniqueId === tech.techniqueId ? null : tech)}
                          className={`w-full text-left p-2 rounded border text-xs transition-all hover:scale-[1.02] hover:shadow-md ${
                            selectedTechnique?.techniqueId === tech.techniqueId
                              ? "ring-2 ring-primary ring-offset-1 ring-offset-background"
                              : ""
                          } ${heatColor(tech.alertCount)}`}
                        >
                          <div className="font-mono font-bold text-[10px] opacity-80">{tech.techniqueId}</div>
                          <div className="font-medium leading-tight mt-0.5 text-[11px]">{tech.techniqueName}</div>
                          {tech.alertCount > 0 && (
                            <div className="text-[10px] opacity-70 mt-1">{tech.alertCount} alerts</div>
                          )}
                        </button>
                      ))}
                    </div>
                  </div>
                ))}
              </div>

              {activeTactics.length === 0 && (
                <div className="flex flex-col items-center justify-center h-64 gap-3 text-muted-foreground">
                  <Shield className="h-12 w-12 opacity-30" />
                  <p className="text-sm">{isError ? "Could not load the techniques. Please reload the page." : "No MITRE technique detections yet"}</p>
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {selectedTechnique && (
        <TechniquePanel technique={selectedTechnique} onClose={() => setSelectedTechnique(null)} />
      )}
    </div>
  );
}
