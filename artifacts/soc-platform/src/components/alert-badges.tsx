import type { Alert } from "@workspace/api-client-react";
import { AlertCircle, AlertTriangle, Info, ShieldAlert } from "lucide-react";
import { Badge } from "@/components/ui/badge";

export function SeverityBadge({ severity }: { severity: string }) {
  switch (severity.toLowerCase()) {
    case 'critical': return <Badge variant="destructive" className="bg-red-600 hover:bg-red-700"><ShieldAlert className="w-3 h-3 mr-1" /> CRITICAL</Badge>;
    case 'high': return <Badge className="bg-orange-500 hover:bg-orange-600 text-white border-transparent"><AlertTriangle className="w-3 h-3 mr-1" /> HIGH</Badge>;
    case 'medium': return <Badge variant="secondary" className="bg-yellow-500/20 text-yellow-500 hover:bg-yellow-500/30"><AlertCircle className="w-3 h-3 mr-1" /> MEDIUM</Badge>;
    case 'low': return <Badge variant="outline" className="text-blue-400 border-blue-400/30"><Info className="w-3 h-3 mr-1" /> LOW</Badge>;
    default: return <Badge variant="outline">{severity}</Badge>;
  }
}

export function AlertStatusBadge({ alert }: { alert: Alert }) {
  if (alert.falsePositive) return <Badge variant="outline" className="text-muted-foreground">False positive</Badge>;
  switch (alert.status.toLowerCase()) {
    case 'new': return <Badge variant="outline" className="border-blue-500/30 text-blue-400">New</Badge>;
    case 'acknowledged': return <Badge variant="outline" className="border-yellow-500/30 text-yellow-500">Acknowledged</Badge>;
    case 'resolved': return <Badge variant="outline" className="border-green-500/30 text-green-500">Resolved</Badge>;
    default: return <Badge variant="outline">{alert.status}</Badge>;
  }
}
