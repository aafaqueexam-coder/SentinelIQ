import { useState, type FormEvent, type ReactNode } from "react";
import {
  getListWazuhConnectionsQueryKey, useCreateWazuhConnection, useUpdateWazuhConnection, type WazuhConnection,
} from "@workspace/api-client-react";
import { useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/hooks/use-toast";
import { apiErrorMessage } from "@/lib/api-error";

/** Adds a connection, or edits the given one. */
export function ConnectionDialog({ connection, children }: { connection?: WazuhConnection; children: ReactNode }) {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const create = useCreateWazuhConnection();
  const update = useUpdateWazuhConnection();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [apiUrl, setApiUrl] = useState("");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [caCertificate, setCaCertificate] = useState("");

  const handleOpenChange = (nextOpen: boolean) => {
    if (nextOpen) {
      setName(connection?.name ?? "");
      setApiUrl(connection?.apiUrl ?? "");
      setUsername(connection?.username ?? "");
      setCaCertificate(connection?.caCertificate ?? "");
    }
    setPassword("");
    setOpen(nextOpen);
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    const details = { name: name.trim(), apiUrl: apiUrl.trim(), username: username.trim(), caCertificate: caCertificate.trim() };
    try {
      if (connection) {
        await update.mutateAsync({ id: connection.id, data: { ...details, ...(password && { password }) } });
      } else {
        await create.mutateAsync({ data: { ...details, password } });
      }
      handleOpenChange(false);
      toast({ title: "Connection saved" });
      await queryClient.invalidateQueries({ queryKey: getListWazuhConnectionsQueryKey() });
    } catch (error) {
      toast({ title: "Could not save the connection", description: apiErrorMessage(error), variant: "destructive" });
    }
  };

  const isSaving = create.isPending || update.isPending;

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogTrigger asChild>{children}</DialogTrigger>
      <DialogContent>
        <form onSubmit={handleSubmit} className="space-y-4">
          <DialogHeader>
            <DialogTitle>{connection ? "Edit connection" : "Add connection"}</DialogTitle>
            <DialogDescription>The password is stored encrypted and is never shown again.</DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label htmlFor="connection-name">Name</Label>
            <Input id="connection-name" required value={name} onChange={(e) => setName(e.target.value)} />
          </div>
          <div className="space-y-2">
            <Label htmlFor="connection-url">Wazuh API address</Label>
            <Input
              id="connection-url" type="url" required pattern="https?://.+" title="Start with https:// or http://"
              placeholder="https://wazuh.example.com:55000" value={apiUrl} onChange={(e) => setApiUrl(e.target.value)}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="connection-username">Username</Label>
            <Input id="connection-username" required autoComplete="off" value={username} onChange={(e) => setUsername(e.target.value)} />
          </div>
          <div className="space-y-2">
            <Label htmlFor="connection-password">Password</Label>
            <Input
              id="connection-password" type="password" required={!connection} autoComplete="new-password"
              placeholder={connection ? "Leave empty to keep the current one" : undefined}
              value={password} onChange={(e) => setPassword(e.target.value)}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="connection-certificate">Server certificate (optional)</Label>
            <Textarea
              id="connection-certificate" rows={3} className="font-mono text-xs" aria-describedby="connection-certificate-help"
              placeholder="-----BEGIN CERTIFICATE-----" value={caCertificate} onChange={(e) => setCaCertificate(e.target.value)}
            />
            <p id="connection-certificate-help" className="text-xs text-muted-foreground">
              Needed when Wazuh uses its own certificate, which is the default. On the Wazuh server, copy the contents
              of <code className="break-all">/var/ossec/api/configuration/ssl/server.crt</code>. Never paste a .key file.
            </p>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => handleOpenChange(false)}>Cancel</Button>
            <Button type="submit" disabled={isSaving}>{isSaving ? "Saving…" : "Save"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
