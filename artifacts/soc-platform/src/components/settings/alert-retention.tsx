import { useEffect } from "react";
import {
  getGetAlertRetentionPreviewQueryKey, getGetAlertRetentionQueryKey, useGetAlertRetention, useGetAlertRetentionPreview, useUpdateAlertRetention,
} from "@workspace/api-client-react";
import { useQueryClient } from "@tanstack/react-query";
import { RetentionForm } from "@/components/settings/retention-form";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

const PERIODS = [30, 90, 180, 365];
const formatCount = (count: number) => `${count.toLocaleString()} ${count === 1 ? "alert" : "alerts"}`;

function Preview({ days, onReady }: { days: number; onReady: () => void }) {
  const params = { days };
  const { data: preview, isError } = useGetAlertRetentionPreview(params, { query: { queryKey: getGetAlertRetentionPreviewQueryKey(params) } });
  const isReady = !!preview;
  useEffect(() => { if (isReady) onReady(); }, [isReady, days]);

  if (!preview) return <p>{isError ? "Could not count the alerts. Please reload the page." : "Counting alerts…"}</p>;
  return (
    <>
      <p>{formatCount(preview.deleted)} would be deleted today. {formatCount(preview.keptForIncidents)} of that age would be kept because of an incident.</p>
      {preview.unresolvedSerious > 0 && (
        <p className="text-yellow-500">
          {formatCount(preview.unresolvedSerious)} of those to be deleted {preview.unresolvedSerious === 1 ? "is" : "are"} critical or high and
          not resolved. Deleting them can raise the security score.
        </p>
      )}
    </>
  );
}

export function AlertRetentionCard() {
  const queryClient = useQueryClient();
  const { data: settings, isError } = useGetAlertRetention();
  const { mutateAsync: save } = useUpdateAlertRetention();

  const handleSave = async (alertDays: number | null) => {
    const updated = await save({ data: { alertDays } });
    queryClient.setQueryData(getGetAlertRetentionQueryKey(), updated);
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-lg">Old alerts</CardTitle>
        <CardDescription>
          SentinelIQ keeps its own copy of each alert, which makes the database grow. Deleting old copies does not change anything
          in Wazuh. Alerts linked to an incident are always kept.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {settings ? (
          <RetentionForm
            id="keep-alerts" items="alerts" settings={{ ...settings, days: settings.alertDays }} periods={PERIODS} onSave={handleSave}
            renderPreview={(days, onReady) => <Preview days={days} onReady={onReady} />}
          />
        ) : <p className="text-sm text-muted-foreground">{isError ? "Could not load this setting. Please reload the page." : "Loading…"}</p>}
      </CardContent>
    </Card>
  );
}
