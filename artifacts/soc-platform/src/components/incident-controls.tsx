import {
  getGetIncidentQueryKey, getGetIncidentTimelineQueryKey, useListUsers, useUpdateIncident,
  type Incident, type IncidentUpdate,
} from "@workspace/api-client-react";
import { useQueryClient } from "@tanstack/react-query";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useToast } from "@/hooks/use-toast";
import { apiErrorMessage } from "@/lib/api-error";

const STATUS_OPTIONS = [["open", "Open"], ["investigating", "Investigating"], ["resolved", "Resolved"]];
const PRIORITY_OPTIONS = [["critical", "Critical"], ["high", "High"], ["medium", "Medium"], ["low", "Low"]];
/** A select option cannot have an empty value. */
const NOBODY = "nobody";

function Choice({ id, label, value, options, disabled, onChange }: {
  id: string; label: string; value: string; options: string[][]; disabled: boolean; onChange: (value: string) => void;
}) {
  return (
    <div className="space-y-1.5 min-w-0">
      <Label htmlFor={id} className="text-xs text-muted-foreground">{label}</Label>
      <Select value={value} onValueChange={onChange} disabled={disabled}>
        <SelectTrigger id={id}><SelectValue placeholder={value} /></SelectTrigger>
        <SelectContent>
          {options.map(([option, text]) => <SelectItem key={option} value={option}>{text}</SelectItem>)}
        </SelectContent>
      </Select>
    </div>
  );
}

/** Status, priority and assignee. Each change is saved immediately. */
export function IncidentControls({ incident }: { incident: Incident }) {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const { data: users } = useListUsers();
  const { mutateAsync: updateIncident, isPending } = useUpdateIncident();

  // Invited people have no permanent id until they sign in, and auditors can only read
  const people = (users ?? [])
    .filter((user) => user.id.startsWith("user_") && user.role !== "auditor")
    .map((user) => [user.id, user.name ?? user.email]);
  const { assigneeId, assigneeName } = incident;
  if (assigneeId && !people.some(([id]) => id === assigneeId)) people.push([assigneeId, assigneeName ?? "Unknown"]);

  const save = async (data: IncidentUpdate) => {
    try {
      const updated = await updateIncident({ id: incident.id, data });
      queryClient.setQueryData(getGetIncidentQueryKey(incident.id), updated);
      toast({ title: "Incident updated" });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["incidents"] }),
        queryClient.invalidateQueries({ queryKey: getGetIncidentTimelineQueryKey(incident.id) }),
      ]);
    } catch (error) {
      toast({ title: "Could not update the incident", description: apiErrorMessage(error), variant: "destructive" });
    }
  };

  return (
    <div className="grid gap-3 sm:grid-cols-3">
      <Choice id="incident-status" label="Status" value={incident.status} options={STATUS_OPTIONS} disabled={isPending} onChange={(status) => save({ status })} />
      <Choice id="incident-change-priority" label="Priority" value={incident.priority} options={PRIORITY_OPTIONS} disabled={isPending} onChange={(priority) => save({ priority })} />
      <Choice
        id="incident-assignee" label="Assigned to" value={assigneeId ?? NOBODY} options={[[NOBODY, "Nobody"], ...people]} disabled={isPending}
        onChange={(id) => save({ assigneeId: id === NOBODY ? null : id })}
      />
    </div>
  );
}
