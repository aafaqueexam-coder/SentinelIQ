import {
  getGetAlertAnalysisQueryKey, useGenerateAlertAnalysis, useGetAlertAnalysis, type AlertAnalysis,
} from "@workspace/api-client-react";
import { useQueryClient } from "@tanstack/react-query";
import { format } from "date-fns";
import { AiAnalysisPanel, AiList } from "@/components/ai-analysis-panel";
import { useToast } from "@/hooks/use-toast";
import { apiErrorMessage } from "@/lib/api-error";

function AnalysisText({ label, text }: { label: string; text: string }) {
  if (!text) return null;
  return (
    <div>
      <p className="text-xs font-medium text-muted-foreground mb-1">{label}</p>
      <p className="text-xs text-foreground/90 leading-relaxed">{text}</p>
    </div>
  );
}

export function AlertAnalysisSection({ alertId, canGenerate }: { alertId: string; canGenerate: boolean }) {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const queryKey = getGetAlertAnalysisQueryKey(alertId);
  // Answers 404 until an analysis was generated
  const { data: analysis, isLoading } = useGetAlertAnalysis(alertId, { query: { queryKey } });
  const { mutateAsync: generate, isPending } = useGenerateAlertAnalysis();

  const handleGenerate = async () => {
    try {
      queryClient.setQueryData(queryKey, await generate({ id: alertId }));
    } catch (error) {
      toast({ title: "Analysis failed", description: apiErrorMessage(error), variant: "destructive" });
    }
  };

  return (
    <div className="space-y-2">
      <AiAnalysisPanel
        analysis={analysis && { ...analysis, details: analysis }}
        isLoading={isLoading} error={false} label="Analysis"
        onGenerate={canGenerate ? handleGenerate : undefined} isGenerating={isPending}
      >
        {(details: AlertAnalysis) => (
          <div className="space-y-4">
            <p className="text-xs text-muted-foreground">
              {details.aiModelUsed
                ? `Written by AI${details.confidenceScore > 0 ? `, which rated its own confidence at ${Math.round(details.confidenceScore * 100)}%` : ""}. Check it before acting on it.`
                : "General guidance. No AI was used, and it does not consider this specific alert."}
            </p>
            <AnalysisText label="What happened" text={details.threatDescription} />
            <AnalysisText label="Possible impact" text={details.businessImpact} />
            <AiList label="Investigation steps" items={details.investigationSteps} />
            <AiList label="Containment ideas" items={details.containmentActions} />
            <AiList label="Remediation plan" items={details.remediationPlan} />
            <AiList label="Recommended actions" items={details.recommendedActions} />
            <p className="text-[10px] text-muted-foreground">Generated {format(new Date(details.generatedAt), "MMM d, HH:mm")}</p>
          </div>
        )}
      </AiAnalysisPanel>
      {canGenerate && (
        <p className="text-xs text-muted-foreground">
          If your administrator has set up an AI service such as OpenAI, generating sends this alert's details to it. Computer names and IP addresses are replaced first, but the description can contain other sensitive details.
        </p>
      )}
    </div>
  );
}
