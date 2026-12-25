import { useGetRecentActivity } from "@workspace/api-client-react";
import { formatDistanceToNow } from "date-fns";
import { Link } from "wouter";
import { SeverityBadge } from "@/components/alert-badges";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";

const SHOWN = 6;

export function RecentAlerts() {
  const { data: events, isError } = useGetRecentActivity();
  return (
    <Card className="bg-card/50 border-border min-w-0">
      <CardHeader className="flex flex-row items-center justify-between space-y-0">
        <CardTitle>Latest alerts</CardTitle>
        <Button variant="outline" size="sm" asChild><Link href="/alerts">View all</Link></Button>
      </CardHeader>
      <CardContent>
        {!events ? (
          isError ? <p className="py-24 text-center text-sm text-muted-foreground">Could not load the alerts. Please reload the page.</p>
            : <Skeleton className="h-[270px] w-full" />
        ) : events.length === 0 ? (
          <p className="py-24 text-center text-sm text-muted-foreground">No alerts collected yet.</p>
        ) : (
          <ul className="divide-y divide-border">
            {events.slice(0, SHOWN).map((event) => (
              <li key={event.id}>
                <Link href={`/alerts/${encodeURIComponent(event.id)}`} className="flex items-center gap-3 rounded px-2 py-2.5 text-sm hover:bg-accent/50">
                  <span className="w-[104px] shrink-0"><SeverityBadge severity={event.severity} /></span>
                  <span className="min-w-0 flex-1 truncate" title={event.message}>{event.message}</span>
                  <time dateTime={event.timestamp} className="shrink-0 text-xs text-muted-foreground">
                    {formatDistanceToNow(new Date(event.timestamp), { addSuffix: true })}
                  </time>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
