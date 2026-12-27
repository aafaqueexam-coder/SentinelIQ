import { useState, type FormEvent, type ReactNode } from "react";
import {
  getListNotificationChannelsQueryKey, useCreateNotificationChannel, useGetEmailStatus, useUpdateNotificationChannel,
  type NotificationChannel, type NotificationChannelInput,
} from "@workspace/api-client-react";
import { useQueryClient } from "@tanstack/react-query";
import { EmailRecipients, splitAddresses } from "@/components/email-recipients";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useToast } from "@/hooks/use-toast";
import { apiErrorMessage } from "@/lib/api-error";

type ChannelType = NotificationChannelInput["type"];

const NO_ALERTS = "none";
const HELP: Record<Exclude<ChannelType, "email">, string> = {
  slack: "In Slack, create an app at api.slack.com/apps, turn on Incoming Webhooks and add one to your channel. Copy its link, which starts with https://hooks.slack.com/services/.",
  teams: "In Teams, open the Workflows app and create a workflow that posts to a channel when a webhook request is received. Copy its link. Links from the older Incoming Webhook connector do not work.",
};

const toFormValues = (channel?: NotificationChannel) => ({
  name: channel?.name ?? "",
  type: (channel?.type ?? "slack") as ChannelType,
  url: "",
  recipients: channel?.recipients.join("\n") ?? "",
  alertMinSeverity: channel ? channel.alertMinSeverity ?? NO_ALERTS : "critical",
  sendsIncidents: channel?.sendsIncidents ?? true,
});

/** Adds a channel, or edits the given one. */
export function ChannelDialog({ channel, children }: { channel?: NotificationChannel; children: ReactNode }) {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const create = useCreateNotificationChannel();
  const update = useUpdateNotificationChannel();
  const { data: email } = useGetEmailStatus();
  const [open, setOpen] = useState(false);
  const [values, setValues] = useState(() => toFormValues(channel));
  const change = (changes: Partial<typeof values>) => setValues((current) => ({ ...current, ...changes }));

  const handleOpenChange = (nextOpen: boolean) => {
    // Also clears a typed link on close
    setValues(toFormValues(channel));
    setOpen(nextOpen);
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    const url = values.url.trim();
    const target = values.type === "email" ? { recipients: splitAddresses(values.recipients) } : url ? { url } : {};
    const details = {
      name: values.name.trim(),
      alertMinSeverity: values.alertMinSeverity === NO_ALERTS ? null : values.alertMinSeverity as "critical" | "high",
      sendsIncidents: values.sendsIncidents,
    };
    try {
      if (channel) await update.mutateAsync({ id: channel.id, data: { ...details, ...target } });
      else await create.mutateAsync({ data: { ...details, type: values.type, ...target } });
      setOpen(false);
      change({ url: "" });
      toast({ title: "Channel saved", description: channel ? undefined : "Press Test to check that messages arrive." });
      await queryClient.invalidateQueries({ queryKey: getListNotificationChannelsQueryKey() });
    } catch (error) {
      toast({ title: "Could not save the channel", description: apiErrorMessage(error), variant: "destructive" });
    }
  };

  const isSaving = create.isPending || update.isPending;
  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogTrigger asChild>{children}</DialogTrigger>
      <DialogContent className="max-h-[90vh] overflow-y-auto">
        <form onSubmit={handleSubmit} className="space-y-4">
          <DialogHeader>
            <DialogTitle>{channel ? "Edit channel" : "Add channel"}</DialogTitle>
            <DialogDescription>
              Messages contain alert descriptions, computer names and incident titles. Everyone who gets them can read these.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label htmlFor="channel-type">Send to</Label>
            <Select value={values.type} onValueChange={(type) => change({ type: type as ChannelType })} disabled={!!channel}>
              <SelectTrigger id="channel-type"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="slack">Slack</SelectItem>
                <SelectItem value="teams">Microsoft Teams</SelectItem>
                <SelectItem value="email">Email</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-2">
            <Label htmlFor="channel-name">Name</Label>
            <Input id="channel-name" required maxLength={100} placeholder="Security team" value={values.name} onChange={(e) => change({ name: e.target.value })} />
          </div>
          {values.type === "email" ? (
            <EmailRecipients id="channel-recipients" required isSetUp={email?.isSetUp} value={values.recipients} onChange={(recipients) => change({ recipients })} />
          ) : <div className="space-y-2">
            <Label htmlFor="channel-url">Webhook link</Label>
            <Input
              id="channel-url" type="password" required={!channel?.hasUrl} autoComplete="new-password" aria-describedby="channel-url-help"
              placeholder={channel?.hasUrl ? "Leave empty to keep it" : undefined} value={values.url} onChange={(e) => change({ url: e.target.value })}
            />
            <p id="channel-url-help" className="text-xs text-muted-foreground">
              {HELP[values.type]} Anyone who has the link can post in your channel, so it is stored encrypted and never shown again.
            </p>
          </div>}
          <div className="space-y-2">
            <Label htmlFor="channel-alerts">Alerts</Label>
            <Select value={values.alertMinSeverity} onValueChange={(alertMinSeverity) => change({ alertMinSeverity: alertMinSeverity as typeof values.alertMinSeverity })}>
              <SelectTrigger id="channel-alerts"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="critical">Critical only</SelectItem>
                <SelectItem value="high">Critical and high</SelectItem>
                <SelectItem value={NO_ALERTS}>None</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="flex items-center gap-2">
            <Checkbox id="channel-incidents" checked={values.sendsIncidents} onCheckedChange={(checked) => change({ sendsIncidents: checked === true })} />
            <Label htmlFor="channel-incidents">New incidents</Label>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => handleOpenChange(false)}>Cancel</Button>
            <Button type="submit" disabled={isSaving || (values.type === "email" && !email?.isSetUp)}>{isSaving ? "Saving…" : "Save"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
