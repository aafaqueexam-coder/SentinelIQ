import { useState, type FormEvent, type ReactNode } from "react";
import { useCreateIncident, type Alert } from "@workspace/api-client-react";
import { useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/hooks/use-toast";

/** Creates an incident. With an alert, the form is filled in from it and the alert is added. */
export function CreateIncidentDialog({ alert, onCreated, children }: {
  alert?: Alert;
  onCreated: (id: string) => void;
  children: ReactNode;
}) {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const { mutateAsync: createIncident, isPending } = useCreateIncident();
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [priority, setPriority] = useState("medium");

  const handleOpenChange = (nextOpen: boolean) => {
    if (nextOpen && alert) {
      setTitle(`${alert.description} (${alert.agentName})`);
      setDescription([`Created from Wazuh rule ${alert.ruleId}.`, alert.sourceIp && `Source IP address: ${alert.sourceIp}.`].filter(Boolean).join(" "));
      setPriority(alert.severity);
    }
    setOpen(nextOpen);
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    try {
      const incident = await createIncident({
        data: { title: title.trim(), description: description.trim() || undefined, priority, ...(alert && { alertIds: [alert.id] }) },
      });
      setOpen(false);
      setTitle("");
      setDescription("");
      setPriority("medium");
      await queryClient.invalidateQueries({ queryKey: ["incidents"] });
      onCreated(incident.id);
    } catch (error) {
      // Keep the form open so nothing typed is lost
      const forbidden = (error as { status?: number }).status === 403;
      toast({
        title: "Could not create the incident",
        description: forbidden ? "Your role does not allow creating incidents." : "Please try again.",
        variant: "destructive",
      });
    }
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogTrigger asChild>{children}</DialogTrigger>
      <DialogContent>
        <form onSubmit={handleSubmit} className="space-y-4">
          <DialogHeader>
            <DialogTitle>Create incident</DialogTitle>
            <DialogDescription>{alert ? "This alert will be added to it." : "It will be added to your organization as open."}</DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label htmlFor="incident-title">Title</Label>
            <Input id="incident-title" value={title} onChange={(e) => setTitle(e.target.value)} />
          </div>
          <div className="space-y-2">
            <Label htmlFor="incident-description">Description (optional)</Label>
            <Textarea id="incident-description" value={description} onChange={(e) => setDescription(e.target.value)} />
          </div>
          <div className="space-y-2">
            <Label htmlFor="incident-priority">Priority</Label>
            <Select value={priority} onValueChange={setPriority}>
              <SelectTrigger id="incident-priority"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="critical">Critical</SelectItem>
                <SelectItem value="high">High</SelectItem>
                <SelectItem value="medium">Medium</SelectItem>
                <SelectItem value="low">Low</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
            <Button type="submit" disabled={!title.trim() || isPending}>{isPending ? "Creating…" : "Create incident"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
