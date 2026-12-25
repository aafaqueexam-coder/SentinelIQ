import {
  getGetIncidentQueryKey, useGetIncident, useListIncidents, type Alert,
} from "@workspace/api-client-react";
import { Plus } from "lucide-react";
import { Link } from "wouter";
import { CreateIncidentDialog } from "@/components/create-incident-dialog";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

const LISTED_INCIDENTS = 100;

function LinkedIncident({ id, canEdit, isSaving, onRemove }: { id: string; canEdit: boolean; isSaving: boolean; onRemove: () => void }) {
  const { data: incident } = useGetIncident(id, { query: { queryKey: getGetIncidentQueryKey(id) } });
  return (
    <div className="space-y-3">
      <p className="text-sm">
        Part of{" "}
        <Link href={`/incidents?id=${encodeURIComponent(id)}`} className="text-primary hover:underline">
          {incident?.title ?? "an incident"}
        </Link>
      </p>
      {canEdit && <Button variant="outline" size="sm" disabled={isSaving} onClick={onRemove}>Remove from incident</Button>}
    </div>
  );
}

function IncidentPicker({ alert, isSaving, onAssign, onCreated }: {
  alert: Alert; isSaving: boolean; onAssign: (incidentId: string) => void; onCreated: () => void;
}) {
  const { data } = useListIncidents({ limit: LISTED_INCIDENTS }, { query: { queryKey: ["incidents", "picker"] } });
  const openIncidents = data?.items.filter((incident) => incident.status !== "resolved") ?? [];
  return (
    <div className="space-y-4">
      <CreateIncidentDialog alert={alert} onCreated={onCreated}>
        <Button size="sm" className="w-full" disabled={isSaving}><Plus className="h-4 w-4 mr-2" />Create incident</Button>
      </CreateIncidentDialog>
      {openIncidents.length > 0 && (
        <div className="space-y-2">
          <Label htmlFor="alert-incident">Or add to an existing one</Label>
          <Select value="" onValueChange={onAssign} disabled={isSaving}>
            <SelectTrigger id="alert-incident"><SelectValue placeholder="Choose an incident" /></SelectTrigger>
            <SelectContent>
              {openIncidents.map((incident) => <SelectItem key={incident.id} value={incident.id}>{incident.title}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
      )}
    </div>
  );
}

/** Shows the alert's incident, or lets people who can edit choose or create one. */
export function AlertIncidentCard({ alert, canEdit, isSaving, onChange, onCreated }: {
  alert: Alert;
  canEdit: boolean;
  isSaving: boolean;
  onChange: (incidentId: string | null) => void;
  onCreated: () => void;
}) {
  return (
    <Card>
      <CardHeader className="pb-3"><CardTitle className="text-sm font-medium">Incident</CardTitle></CardHeader>
      <CardContent>
        {alert.incidentId ? (
          <LinkedIncident id={alert.incidentId} canEdit={canEdit} isSaving={isSaving} onRemove={() => onChange(null)} />
        ) : canEdit ? (
          <IncidentPicker alert={alert} isSaving={isSaving} onAssign={onChange} onCreated={onCreated} />
        ) : (
          <p className="text-sm text-muted-foreground">Not part of an incident.</p>
        )}
      </CardContent>
    </Card>
  );
}
