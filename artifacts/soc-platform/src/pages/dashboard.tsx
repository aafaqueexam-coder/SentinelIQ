import { useGetDashboard, useGetSecurityScore, getGetDashboardQueryKey, type SecurityScore } from "@workspace/api-client-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { AlertTriangle, Bug, Server, Shield, ShieldAlert } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import { AlertTrends } from "@/components/alert-trends";
import { RecentAlerts } from "@/components/recent-alerts";
import { SecurityScoreDetails } from "@/components/security-score-details";

function describeMissing({ missing }: SecurityScore): string {
  return missing.length === 3 ? "Needs data from Wazuh" : `Needs ${missing.join(" and ")} from Wazuh`;
}

export default function Dashboard() {
  const { data: score, isError: isScoreError } = useGetSecurityScore();
  const { data: dashboard, isLoading, isError } = useGetDashboard({ query: { queryKey: getGetDashboardQueryKey() } });

  if (isLoading) {
    return (
      <div className="space-y-6">
        <h1 className="text-3xl font-bold tracking-tight">Overview</h1>
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
          {[...Array(4)].map((_, i) => (
            <Card key={i}><CardContent className="p-6"><Skeleton className="h-12 w-full" /></CardContent></Card>
          ))}
        </div>
      </div>
    );
  }

  // Zeros would look like good news
  if (isError || !dashboard) {
    return (
      <div className="space-y-6">
        <h1 className="text-3xl font-bold tracking-tight">Overview</h1>
        <p className="text-muted-foreground">Could not load the overview. Please reload the page.</p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="text-3xl font-bold tracking-tight">Overview</h1>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
        <Card className="bg-card/50 border-border">
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">Security Score</CardTitle>
            <Shield className="h-4 w-4 text-primary" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">{score?.score == null ? "—" : `${score.score}/100`}</div>
            <div className="text-xs text-muted-foreground mt-1">
              {isScoreError ? "Could not load the score"
                : score?.score === null ? describeMissing(score)
                : score?.isOutdated && "May be outdated: the last Wazuh sync failed"}
            </div>
          </CardContent>
        </Card>
        
        <Card className="bg-card/50 border-border">
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">Active Alerts</CardTitle>
            <AlertTriangle className="h-4 w-4 text-destructive" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold text-destructive">{dashboard.totalAlerts}</div>
            <div className="text-xs text-muted-foreground mt-1">
              <span className="text-destructive font-medium">{dashboard.criticalAlerts} Critical</span>, {dashboard.highAlerts} High
            </div>
          </CardContent>
        </Card>

        <Card className="bg-card/50 border-border">
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">Active Incidents</CardTitle>
            <ShieldAlert className="h-4 w-4 text-orange-500" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold text-orange-500">{dashboard.activeIncidents}</div>
          </CardContent>
        </Card>

        <Card className="bg-card/50 border-border">
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">Vulnerable Assets</CardTitle>
            <Bug className="h-4 w-4 text-yellow-500" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold text-yellow-500">{dashboard.vulnerableAssets}</div>
          </CardContent>
        </Card>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
        <AlertTrends />
        <RecentAlerts />
      </div>

      {score?.score != null && <SecurityScoreDetails score={score} />}
    </div>
  );
}
