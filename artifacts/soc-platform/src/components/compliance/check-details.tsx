import { useGetComplianceCheck, type FailedCheck } from "@workspace/api-client-react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";

function Section({ title, text }: { title: string; text: string | null }) {
  if (!text) return null;
  return (
    <section>
      <h3 className="mb-1 text-xs text-muted-foreground">{title}</h3>
      <p className="whitespace-pre-wrap text-sm [overflow-wrap:anywhere]">{text}</p>
    </section>
  );
}

function Details({ check }: { check: FailedCheck }) {
  const { data, isError } = useGetComplianceCheck(check.id);
  if (isError) return <p className="text-sm text-muted-foreground">Could not load this check. It may have been removed in Wazuh.</p>;
  if (!data) return <Skeleton className="h-40 w-full" />;
  const hidden = data.failed - data.failedComputers.length;
  return (
    <div className="space-y-4">
      <Section title={`Failed on ${data.failed} ${data.failed === 1 ? "computer" : "computers"}`} text={data.failedComputers.join(", ") + (hidden > 0 ? ` and ${hidden} more` : "")} />
      <Section title="What it checks" text={data.description} />
      <Section title="Why it matters" text={data.rationale} />
      <Section title="How to fix it" text={data.remediation} />
      <section>
        <h3 className="mb-1 text-xs text-muted-foreground">Requirements</h3>
        <ul className="space-y-1 text-sm">
          {check.requirements.map(({ framework, requirements }) => (
            <li key={framework} className="[overflow-wrap:anywhere]">{framework}: {requirements.join(", ") || "not specified"}</li>
          ))}
        </ul>
      </section>
    </div>
  );
}

export function CheckDetails({ check, onClose }: { check: FailedCheck | null; onClose: () => void }) {
  return (
    <Dialog open={!!check} onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="max-h-[85vh] max-w-2xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="pr-6 leading-snug">{check?.title}</DialogTitle>
          <DialogDescription>Written by the authors of the Wazuh policy. Try changes on a test computer first.</DialogDescription>
        </DialogHeader>
        {check && <Details key={check.id} check={check} />}
      </DialogContent>
    </Dialog>
  );
}
