import { useState, type FormEvent, type ReactNode } from "react";
import { getGetIncidentQueryKey, getGetIncidentTimelineQueryKey, useUpdateIncident, type Incident } from "@workspace/api-client-react";
import { useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/hooks/use-toast";
import { apiErrorMessage } from "@/lib/api-error";

export function EditIncidentDialog({ incident, children }: { incident: Incident; children: ReactNode }) {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const { mutateAsync: updateIncident, isPending } = useUpdateIncident();
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");

  const handleOpenChange = (nextOpen: boolean) => {
    setTitle(incident.title);
    setDescription(incident.description ?? "");
    setOpen(nextOpen);
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    try {
      const updated = await updateIncident({ id: incident.id, data: { title, description } });
      queryClient.setQueryData(getGetIncidentQueryKey(incident.id), updated);
      setOpen(false);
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
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogTrigger asChild>{children}</DialogTrigger>
      <DialogContent>
        <form onSubmit={handleSubmit} className="space-y-4">
          <DialogHeader>
            <DialogTitle>Edit incident</DialogTitle>
            <DialogDescription>The history shows who edited it, but not the earlier text.</DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label htmlFor="edit-incident-title">Title</Label>
            <Input id="edit-incident-title" value={title} onChange={(e) => setTitle(e.target.value)} />
          </div>
          <div className="space-y-2">
            <Label htmlFor="edit-incident-description">Description (optional)</Label>
            <Textarea id="edit-incident-description" rows={6} value={description} onChange={(e) => setDescription(e.target.value)} />
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => handleOpenChange(false)}>Cancel</Button>
            <Button type="submit" disabled={!title.trim() || isPending}>{isPending ? "Saving…" : "Save"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
