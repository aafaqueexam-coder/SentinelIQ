import { CheckSquare } from "lucide-react";

export default function Compliance() {
  return (
    <div className="space-y-6">
      <h1 className="text-3xl font-bold tracking-tight">Compliance</h1>
      <div className="flex flex-col items-center gap-3 py-24 text-center text-muted-foreground">
        <CheckSquare className="h-10 w-10 opacity-30" aria-hidden="true" />
        <p className="font-medium text-foreground">Compliance is not measured yet</p>
        <p className="max-w-md text-sm">
          SentinelIQ does not check your systems against ISO 27001, PCI DSS, SOC 2, NIST or CIS. The scores shown here
          before were examples, not results.
        </p>
      </div>
    </div>
  );
}
