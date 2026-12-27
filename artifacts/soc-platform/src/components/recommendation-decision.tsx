import { useId, useState } from "react";
import {
  getListRuleTuningDecisionsQueryKey, useDecideRuleTuning, useDeleteRuleTuningDecision,
  type RuleTuningDecision, type RuleTuningRecommendation,
} from "@workspace/api-client-react";
import { useQueryClient } from "@tanstack/react-query";
import { format } from "date-fns";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/hooks/use-toast";
import { apiErrorMessage } from "@/lib/api-error";

const MAX_LENGTH = 2_000;

function DecisionSummary({ decision }: { decision: RuleTuningDecision }) {
  const isApproved = decision.decision === "approved";
  const wasChanged = isApproved && decision.approvedChange !== decision.suggestedChange;
  return (
    <div className="space-y-1 text-sm">
      <p>
        <span className="font-medium">{isApproved ? wasChanged ? "Approved with changes" : "Approved" : "Rejected"}</span>
        <span className="text-muted-foreground"> by {decision.decidedByName} on {format(new Date(decision.decidedAt), "MMM d, yyyy")}</span>
      </p>
      {isApproved && <p className="whitespace-pre-wrap break-words">{decision.approvedChange}</p>}
      {decision.note && <p className="whitespace-pre-wrap break-words text-muted-foreground">Note: {decision.note}</p>}
    </div>
  );
}

/** Shows what was decided about a recommendation, or lets people decide. */
export function RecommendationDecision({ rec, decision, canDecide }: {
  rec: RuleTuningRecommendation; decision?: RuleTuningDecision; canDecide: boolean;
}) {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const { mutateAsync: decide, isPending: isDeciding } = useDecideRuleTuning();
  const { mutateAsync: takeBack, isPending: isTakingBack } = useDeleteRuleTuningDecision();
  const [choice, setChoice] = useState<RuleTuningDecision["decision"] | null>(null);
  const [change, setChange] = useState("");
  const [note, setNote] = useState("");
  const id = useId();

  const run = async (action: () => Promise<unknown>) => {
    try {
      await action();
      setChoice(null);
    } catch (error) {
      toast({ title: "Could not save the decision", description: apiErrorMessage(error), variant: "destructive" });
    }
    await queryClient.invalidateQueries({ queryKey: getListRuleTuningDecisionsQueryKey() });
  };
  const open = (next: RuleTuningDecision["decision"]) => {
    setChange(rec.suggestedChange);
    setNote("");
    setChoice(next);
  };

  if (decision) {
    return (
      <div className="flex items-start justify-between gap-4 border-t border-border/50 pt-4">
        <DecisionSummary decision={decision} />
        {canDecide && <Button variant="outline" size="sm" disabled={isTakingBack} onClick={() => run(() => takeBack({ id: decision.id }))}>Take back</Button>}
      </div>
    );
  }
  if (!choice) {
    return (
      <div className="flex gap-2 border-t border-border/50 pt-4">
        <Button size="sm" onClick={() => open("approved")}>Approve…</Button>
        <Button size="sm" variant="outline" onClick={() => open("rejected")}>Reject…</Button>
      </div>
    );
  }
  const isApproving = choice === "approved";
  return (
    <form
      className="space-y-3 border-t border-border/50 pt-4"
      onSubmit={(event) => {
        event.preventDefault();
        const { ruleId, ruleName, action } = rec;
        void run(() => decide({ data: { ruleId, ruleName, action, decision: choice, note, ...(isApproving && { approvedChange: change }) } }));
      }}
    >
      {isApproving && (
        <div className="space-y-2">
          <Label htmlFor={`${id}-change`}>Change to make in Wazuh</Label>
          <Textarea id={`${id}-change`} required rows={3} maxLength={MAX_LENGTH} value={change} onChange={(e) => setChange(e.target.value)} />
        </div>
      )}
      <div className="space-y-2">
        <Label htmlFor={`${id}-note`}>{isApproving ? "Note" : "Reason"} (optional)</Label>
        <Textarea id={`${id}-note`} rows={2} maxLength={MAX_LENGTH} value={note} onChange={(e) => setNote(e.target.value)} />
      </div>
      <div className="flex gap-2">
        <Button type="submit" size="sm" disabled={isDeciding}>{isApproving ? "Approve" : "Reject"}</Button>
        <Button type="button" size="sm" variant="outline" onClick={() => setChoice(null)}>Cancel</Button>
      </div>
    </form>
  );
}
