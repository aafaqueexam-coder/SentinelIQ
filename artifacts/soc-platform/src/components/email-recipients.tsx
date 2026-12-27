import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";

export const splitAddresses = (text: string): string[] => text.split(/[\s,;]+/).filter(Boolean);

export function EmailRecipients({ id, value, onChange, isSetUp, required }: {
  id: string; value: string; onChange: (value: string) => void; isSetUp?: boolean; required?: boolean;
}) {
  return (
    <div className="space-y-2">
      <Label htmlFor={id}>Email addresses{required ? "" : " (optional)"}</Label>
      <Textarea
        id={id} rows={3} required={required} disabled={!isSetUp} placeholder="soc@example.com" aria-describedby={`${id}-help`}
        value={value} onChange={(e) => onChange(e.target.value)}
      />
      <p id={`${id}-help`} className="text-xs text-muted-foreground">
        {isSetUp === false
          ? "Email is not set up on the server yet. Ask your administrator to set SMTP_HOST and EMAIL_FROM."
          : "One per line, up to 20. The recipients do not need an account in SentinelIQ, so check the addresses."}
      </p>
    </div>
  );
}
