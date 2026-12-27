import { useEffect } from "react";
import {
  getListDataRetentionQueryKey, useGetDataRetentionPreview, useListDataRetention, useUpdateDataRetention, type DataRetention, type DataRetentionKind,
} from "@workspace/api-client-react";
import { useQueryClient } from "@tanstack/react-query";
import { AlertRetentionCard } from "@/components/settings/alert-retention";
import { RetentionForm } from "@/components/settings/retention-form";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

const PERIODS = [30, 90, 180, 365, 730, 1825];
const KINDS: Record<DataRetentionKind, { title: string; items: string; description: string }> = {
  vulnerabilities: {
    title: "Fixed vulnerabilities", items: "fixed vulnerabilities",
    description: "Counted from the day they were fixed. Their notes are deleted too. Open vulnerabilities are always kept.",
  },
  incidents: {
    title: "Resolved incidents", items: "resolved incidents",
    description: "Counted from the day they were resolved. Their notes and history are deleted too. Their alerts are then kept as long as other alerts. Unresolved incidents are always kept.",
  },
  "ai-answers": {
    title: "AI answers", items: "AI answers",
    description: "What the AI wrote about alerts, incidents and vulnerabilities, and everyone's conversations with the AI Assistant that were not continued since.",
  },
  "activity-log": {
    title: "Activity log", items: "activity log entries",
    description: "The record of who changed what. It is kept for at least a year, so that nobody can quickly hide what they did.",
  },
};

function Preview({ kind, days, onReady }: { kind: DataRetentionKind; days: number; onReady: () => void }) {
  const { data: preview, isError } = useGetDataRetentionPreview(kind, String(days));
  const isReady = !!preview;
  useEffect(() => { if (isReady) onReady(); }, [isReady, days]);

  if (!preview) return <p>{isError ? "Could not count them. Please reload the page." : "Counting…"}</p>;
  return <p>{preview.deleted.toLocaleString()} would be deleted today.</p>;
}

function DataRetentionCard({ settings }: { settings: DataRetention }) {
  const queryClient = useQueryClient();
  const { mutateAsync: save } = useUpdateDataRetention();
  const { kind, minDays } = settings;
  const { title, items, description } = KINDS[kind];

  const handleSave = async (days: number | null) => {
    const updated = await save({ kind, data: { days } });
    queryClient.setQueryData<DataRetention[]>(getListDataRetentionQueryKey(), (all) => all?.map((other) => (other.kind === kind ? updated : other)));
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-lg">{title}</CardTitle>
        <CardDescription>{description}</CardDescription>
      </CardHeader>
      <CardContent>
        <RetentionForm
          id={`keep-${kind}`} items={items} settings={settings} periods={PERIODS.filter((days) => days >= minDays)} onSave={handleSave}
          renderPreview={(days, onReady) => <Preview kind={kind} days={days} onReady={onReady} />}
        />
      </CardContent>
    </Card>
  );
}

export function DataSettings() {
  const { data: settings, isError } = useListDataRetention();
  return (
    <div className="space-y-6">
      <AlertRetentionCard />
      {settings?.map((setting) => <DataRetentionCard key={setting.kind} settings={setting} />)}
      {isError && <p className="text-sm text-muted-foreground">Could not load the other settings. Please reload the page.</p>}
    </div>
  );
}
