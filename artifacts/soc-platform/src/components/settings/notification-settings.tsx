import {
  getListNotificationChannelsQueryKey, useDeleteNotificationChannel, useListNotificationChannels, useTestNotificationChannel,
  useUpdateNotificationChannel, type NotificationChannel,
} from "@workspace/api-client-react";
import { useQueryClient } from "@tanstack/react-query";
import { formatDistanceToNow } from "date-fns";
import { Pencil, Plus } from "lucide-react";
import { ChannelDialog } from "@/components/settings/channel-dialog";
import { ConfirmDelete } from "@/components/settings/confirm-delete";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useToast } from "@/hooks/use-toast";
import { apiErrorMessage } from "@/lib/api-error";

const TYPES: Record<string, string> = { slack: "Slack", teams: "Microsoft Teams", email: "Email" };

function describeContents({ alertMinSeverity, sendsIncidents }: NotificationChannel): string {
  const alerts = { critical: "Critical alerts", high: "Critical and high alerts", none: "" }[alertMinSeverity ?? "none"];
  if (!sendsIncidents) return alerts || "Nothing";
  return alerts ? `${alerts}, new incidents` : "New incidents";
}

export function NotificationSettings() {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const { data: channels, isLoading, isError } = useListNotificationChannels();
  const { mutateAsync: sendTest, isPending: isTesting, variables: testing } = useTestNotificationChannel();
  const { mutateAsync: update } = useUpdateNotificationChannel();
  const { mutateAsync: remove } = useDeleteNotificationChannel();
  const refresh = () => queryClient.invalidateQueries({ queryKey: getListNotificationChannelsQueryKey() });

  const run = async (action: () => Promise<unknown>, failure: string) => {
    try {
      await action();
    } catch (error) {
      toast({ title: failure, description: apiErrorMessage(error), variant: "destructive" });
    }
    await refresh();
  };
  const handleTest = (id: string) => run(async () => {
    const { success, message } = await sendTest({ id });
    toast({ title: success ? "Test message sent" : "Test failed", description: message, variant: success ? "default" : "destructive" });
  }, "Could not test the channel");

  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-4 space-y-0">
        <div className="flex-1 basis-60 space-y-1.5">
          <CardTitle className="text-lg">Notifications</CardTitle>
          <CardDescription>
            Sends new alerts and incidents to Slack, Teams or email within a few minutes. Several new ones are combined in one message.
          </CardDescription>
        </div>
        <ChannelDialog><Button size="sm"><Plus className="h-4 w-4 mr-2" />Add channel</Button></ChannelDialog>
      </CardHeader>
      <CardContent>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Name</TableHead>
              <TableHead>Sends</TableHead>
              <TableHead>Last message</TableHead>
              <TableHead>On</TableHead>
              <TableHead><span className="sr-only">Actions</span></TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {!channels?.length ? (
              <TableRow>
                <TableCell colSpan={5} className="h-24 text-center text-muted-foreground">
                  {isLoading ? "Loading…" : isError ? "Could not load channels. Please reload the page." : "No channels yet."}
                </TableCell>
              </TableRow>
            ) : channels.map((channel) => (
              <TableRow key={channel.id}>
                <TableCell>
                  <div className="font-medium [overflow-wrap:anywhere]">{channel.name}</div>
                  <div className="text-xs text-muted-foreground">{TYPES[channel.type] ?? `${channel.type} is not supported`}</div>
                  {channel.type === "email" && <div className="text-xs text-muted-foreground [overflow-wrap:anywhere]">{channel.recipients.join(", ")}</div>}
                </TableCell>
                <TableCell>{describeContents(channel)}</TableCell>
                <TableCell className="text-sm text-muted-foreground">
                  {channel.lastSentAt ? formatDistanceToNow(new Date(channel.lastSentAt), { addSuffix: true }) : "None yet"}
                  {channel.lastError && <p className="mt-1 max-w-[260px] text-xs text-red-400">{channel.lastError}</p>}
                  {!channel.hasUrl && channel.type !== "email" && <p className="mt-1 text-xs text-red-400">No webhook link saved</p>}
                </TableCell>
                <TableCell>
                  <Switch
                    aria-label={`Send to ${channel.name}`} checked={channel.enabled}
                    onCheckedChange={(enabled) => run(() => update({ id: channel.id, data: { enabled } }), "Could not change the channel")}
                  />
                </TableCell>
                <TableCell>
                  <div className="flex items-center justify-end gap-1">
                    <Button variant="outline" size="sm" disabled={isTesting} onClick={() => handleTest(channel.id)}>
                      {isTesting && testing?.id === channel.id ? "Sending…" : "Test"}
                    </Button>
                    {channel.type in TYPES && (
                      <ChannelDialog channel={channel}>
                        <Button variant="ghost" size="icon" aria-label={`Edit ${channel.name}`}><Pencil className="h-4 w-4" /></Button>
                      </ChannelDialog>
                    )}
                    <ConfirmDelete
                      label={`Remove ${channel.name}`} title={`Remove ${channel.name}?`}
                      description={channel.type === "email" ? "No more emails are sent." : "The saved link is deleted and no more messages are sent. The link keeps working until you delete it in Slack or Teams."}
                      onConfirm={() => run(() => remove({ id: channel.id }), "Could not remove the channel")}
                    />
                  </div>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  );
}
