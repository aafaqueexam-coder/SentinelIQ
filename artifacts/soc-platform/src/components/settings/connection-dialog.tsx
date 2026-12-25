import { useState, type FormEvent, type ReactNode } from "react";
import {
  getListWazuhConnectionsQueryKey, useCreateWazuhConnection, useUpdateWazuhConnection, type WazuhConnection,
} from "@workspace/api-client-react";
import { useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/hooks/use-toast";
import { apiErrorMessage } from "@/lib/api-error";

const DEFAULT_ALERT_LEVEL = 7;
/** The lowest Wazuh rule level of each severity. */
const ALERT_LEVELS = [
  { level: 0, label: "All alerts" },
  { level: 7, label: "Medium and above" },
  { level: 12, label: "High and above" },
  { level: 15, label: "Critical only" },
];

function toFormValues(connection?: WazuhConnection) {
  return {
    name: connection?.name ?? "",
    apiUrl: connection?.apiUrl ?? "",
    username: connection?.username ?? "",
    password: "",
    caCertificate: connection?.caCertificate ?? "",
    indexerUrl: connection?.indexerUrl ?? "",
    indexerUsername: connection?.indexerUsername ?? "",
    indexerPassword: "",
    indexerCaCertificate: connection?.indexerCaCertificate ?? "",
    alertMinLevel: connection?.alertMinLevel ?? DEFAULT_ALERT_LEVEL,
  };
}

function ServerFields({ idPrefix, labelPrefix, addressLabel, placeholder, required, hasPassword, values, onChange, certificateHelp }: {
  idPrefix: string;
  labelPrefix?: string;
  addressLabel: string;
  placeholder: string;
  required: boolean;
  hasPassword: boolean;
  values: { url: string; username: string; password: string; certificate: string };
  onChange: (field: "url" | "username" | "password" | "certificate", value: string) => void;
  certificateHelp: ReactNode;
}) {
  const label = (text: string) => (labelPrefix ? `${labelPrefix} ${text.toLowerCase()}` : text);
  return (
    <>
      <div className="space-y-2">
        <Label htmlFor={`${idPrefix}-url`}>{addressLabel}</Label>
        <Input
          id={`${idPrefix}-url`} type="url" required={required} pattern="https?://.+" title="Start with https:// or http://"
          placeholder={placeholder} value={values.url} onChange={(e) => onChange("url", e.target.value)}
        />
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-2">
          <Label htmlFor={`${idPrefix}-username`}>{label("Username")}</Label>
          <Input
            id={`${idPrefix}-username`} required={required} autoComplete="off"
            value={values.username} onChange={(e) => onChange("username", e.target.value)}
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor={`${idPrefix}-password`}>{label("Password")}</Label>
          <Input
            id={`${idPrefix}-password`} type="password" required={required && !hasPassword} autoComplete="new-password"
            placeholder={hasPassword ? "Leave empty to keep it" : undefined}
            value={values.password} onChange={(e) => onChange("password", e.target.value)}
          />
        </div>
      </div>
      <div className="space-y-2">
        <Label htmlFor={`${idPrefix}-certificate`}>{label("Server certificate")} (optional)</Label>
        <Textarea
          id={`${idPrefix}-certificate`} rows={3} className="font-mono text-xs" aria-describedby={`${idPrefix}-certificate-help`}
          placeholder="-----BEGIN CERTIFICATE-----" value={values.certificate} onChange={(e) => onChange("certificate", e.target.value)}
        />
        <p id={`${idPrefix}-certificate-help`} className="text-xs text-muted-foreground">{certificateHelp}</p>
      </div>
    </>
  );
}

/** Adds a connection, or edits the given one. */
export function ConnectionDialog({ connection, children }: { connection?: WazuhConnection; children: ReactNode }) {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const create = useCreateWazuhConnection();
  const update = useUpdateWazuhConnection();
  const [open, setOpen] = useState(false);
  const [values, setValues] = useState(() => toFormValues(connection));
  const change = (changes: Partial<typeof values>) => setValues((current) => ({ ...current, ...changes }));

  const handleOpenChange = (nextOpen: boolean) => {
    // Also clears typed passwords on close
    setValues(toFormValues(connection));
    setOpen(nextOpen);
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    const { password, indexerPassword, ...rest } = values;
    const details = {
      name: rest.name.trim(),
      apiUrl: rest.apiUrl.trim(),
      username: rest.username.trim(),
      caCertificate: rest.caCertificate.trim(),
      indexerUrl: rest.indexerUrl.trim(),
      indexerUsername: rest.indexerUsername.trim(),
      indexerCaCertificate: rest.indexerCaCertificate.trim(),
      alertMinLevel: rest.alertMinLevel,
      ...(indexerPassword && { indexerPassword }),
    };
    try {
      if (connection) {
        await update.mutateAsync({ id: connection.id, data: { ...details, ...(password && { password }) } });
      } else {
        await create.mutateAsync({ data: { ...details, password } });
      }
      setOpen(false);
      change({ password: "", indexerPassword: "" });
      toast({ title: "Connection saved" });
      await queryClient.invalidateQueries({ queryKey: getListWazuhConnectionsQueryKey() });
    } catch (error) {
      toast({ title: "Could not save the connection", description: apiErrorMessage(error), variant: "destructive" });
    }
  };

  const isSaving = create.isPending || update.isPending;
  const collectsAlerts = values.indexerUrl.trim() !== "";

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogTrigger asChild>{children}</DialogTrigger>
      <DialogContent className="max-h-[90vh] overflow-y-auto">
        <form onSubmit={handleSubmit} className="space-y-4">
          <DialogHeader>
            <DialogTitle>{connection ? "Edit connection" : "Add connection"}</DialogTitle>
            <DialogDescription>Passwords are stored encrypted and are never shown again.</DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label htmlFor="connection-name">Name</Label>
            <Input id="connection-name" required value={values.name} onChange={(e) => change({ name: e.target.value })} />
          </div>
          <ServerFields
            idPrefix="connection" addressLabel="Wazuh API address" placeholder="https://wazuh.example.com:55000"
            required hasPassword={!!connection}
            values={{ url: values.apiUrl, username: values.username, password: values.password, certificate: values.caCertificate }}
            onChange={(field, value) =>
              change({ [{ url: "apiUrl", username: "username", password: "password", certificate: "caCertificate" }[field]]: value })
            }
            certificateHelp={<>
              Needed when Wazuh uses its own certificate, which is the default. On the Wazuh server, copy the contents
              of <code className="break-all">/var/ossec/api/configuration/ssl/server.crt</code>. Never paste a .key file.
            </>}
          />
          <fieldset className="space-y-4 border-t border-border pt-4">
            <legend className="sr-only">Alerts and vulnerabilities</legend>
            <div className="space-y-1">
              <h3 className="font-medium" aria-hidden="true">Alerts and vulnerabilities (optional)</h3>
              <p className="text-xs text-muted-foreground">
                Wazuh keeps these in its indexer, which has its own address and user. Leave the address empty to collect agents only.
              </p>
            </div>
            <ServerFields
              idPrefix="indexer" labelPrefix="Indexer" addressLabel="Indexer address" placeholder="https://wazuh.example.com:9200"
              required={collectsAlerts} hasPassword={!!connection?.indexerUrl}
              values={{ url: values.indexerUrl, username: values.indexerUsername, password: values.indexerPassword, certificate: values.indexerCaCertificate }}
              onChange={(field, value) =>
                change({ [{ url: "indexerUrl", username: "indexerUsername", password: "indexerPassword", certificate: "indexerCaCertificate" }[field]]: value })
              }
              certificateHelp={<>
                The indexer has a different certificate, usually a .pem file in <code className="break-all">/etc/wazuh-indexer/certs</code>.
                Never paste a file with "key" in its name.
              </>}
            />
            <div className="space-y-2">
              <Label htmlFor="connection-level">Collect</Label>
              <Select value={String(values.alertMinLevel)} onValueChange={(level) => change({ alertMinLevel: Number(level) })}>
                <SelectTrigger id="connection-level"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {ALERT_LEVELS.map(({ level, label }) => <SelectItem key={level} value={String(level)}>{label}</SelectItem>)}
                </SelectContent>
              </Select>
              <p className="text-xs text-muted-foreground">
                The first sync covers the last 7 days. "All alerts" can be a very large number.
              </p>
            </div>
          </fieldset>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => handleOpenChange(false)}>Cancel</Button>
            <Button type="submit" disabled={isSaving}>{isSaving ? "Saving…" : "Save"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
