import { useState } from "react";
import { getGetThreatTrendsQueryKey, useGetThreatTrends, type ThreatTrendPoint } from "@workspace/api-client-react";
import { keepPreviousData } from "@tanstack/react-query";
import { format, parseISO } from "date-fns";
import { Bar, BarChart, CartesianGrid, Tooltip, XAxis, YAxis } from "recharts";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { ChartContainer } from "@/components/ui/chart";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

/** Bottom to top. The colors stay distinguishable for color-blind people. */
const SEVERITIES = [
  { key: "low", label: "Low", color: "#3b82f6" },
  { key: "medium", label: "Medium", color: "#fde047" },
  { key: "high", label: "High", color: "#f97316" },
  { key: "critical", label: "Critical", color: "#d01f1f" },
] as const;
const WORST_FIRST = SEVERITIES.toReversed();
const TIME_ZONE = Intl.DateTimeFormat().resolvedOptions().timeZone;
const GAP = 2;
const CORNER = 4;

const countAlerts = (day: ThreatTrendPoint) => SEVERITIES.reduce((sum, { key }) => sum + day[key], 0);
const formatDay = (date: string) => format(parseISO(date), "MMM d");

function Swatch({ color }: { color: string }) {
  return <span className="h-2.5 w-2.5 shrink-0 rounded-[2px]" style={{ backgroundColor: color }} aria-hidden="true" />;
}

/** One severity of one day, with a gap to the one below and a rounded top on the highest one. */
function Segment({ index, x = 0, y = 0, width = 0, height = 0, payload }: {
  index: number; x?: number; y?: number; width?: number; height?: number; payload?: ThreatTrendPoint;
}) {
  if (!payload || height <= 0) return null;
  const isBottom = SEVERITIES.slice(0, index).every(({ key }) => !payload[key]);
  const isTop = SEVERITIES.slice(index + 1).every(({ key }) => !payload[key]);
  const visibleHeight = isBottom ? height : Math.max(height - GAP, 1);
  const r = isTop ? Math.min(CORNER, visibleHeight, width / 2) : 0;
  const bottom = y + visibleHeight;
  return (
    <path
      fill={SEVERITIES[index].color}
      d={`M${x},${bottom}V${y + r}Q${x},${y} ${x + r},${y}H${x + width - r}Q${x + width},${y} ${x + width},${y + r}V${bottom}Z`}
    />
  );
}

function DayTooltip({ active, payload }: { active?: boolean; payload?: { payload: ThreatTrendPoint }[] }) {
  const day = payload?.[0]?.payload;
  if (!active || !day) return null;
  return (
    <div className="min-w-[9rem] space-y-1 rounded-lg border border-border bg-popover px-3 py-2 text-xs shadow-xl">
      <div className="font-medium">{format(parseISO(day.date), "EEEE, MMM d")}</div>
      {WORST_FIRST.map(({ key, label, color }) => (
        <div key={key} className="flex items-center gap-2">
          <Swatch color={color} />
          <span className="text-muted-foreground">{label}</span>
          <span className="ml-auto font-medium tabular-nums">{day[key].toLocaleString()}</span>
        </div>
      ))}
    </div>
  );
}

function TrendChart({ days }: { days: ThreatTrendPoint[] }) {
  return (
    <>
      <div className="mb-3 flex flex-wrap gap-4 text-xs text-muted-foreground">
        {WORST_FIRST.map(({ key, label, color }) => (
          <span key={key} className="flex items-center gap-1.5"><Swatch color={color} />{label}</span>
        ))}
      </div>
      <ChartContainer config={{}} className="aspect-auto h-[240px] w-full">
        <BarChart data={days} margin={{ top: 4, right: 0, bottom: 0, left: 0 }} accessibilityLayer>
          <CartesianGrid vertical={false} stroke="hsl(var(--border))" />
          <XAxis dataKey="date" tickFormatter={formatDay} tickLine={false} axisLine={false} tickMargin={8} minTickGap={16} />
          <YAxis allowDecimals={false} tickLine={false} axisLine={false} width={44} tickFormatter={(value: number) => value.toLocaleString()} />
          <Tooltip content={<DayTooltip />} cursor={{ fill: "hsl(var(--muted))", opacity: 0.5 }} isAnimationActive={false} />
          {SEVERITIES.map(({ key, color }, index) => (
            <Bar key={key} dataKey={key} stackId="alerts" fill={color} maxBarSize={24} isAnimationActive={false} shape={<Segment index={index} />} />
          ))}
        </BarChart>
      </ChartContainer>
    </>
  );
}

function TrendTable({ days }: { days: ThreatTrendPoint[] }) {
  return (
    <div className="max-h-[270px] overflow-y-auto">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Day</TableHead>
            {WORST_FIRST.map(({ key, label }) => <TableHead key={key} className="text-right">{label}</TableHead>)}
          </TableRow>
        </TableHeader>
        <TableBody>
          {days.toReversed().map((day) => (
            <TableRow key={day.date}>
              <TableCell>{formatDay(day.date)}</TableCell>
              {WORST_FIRST.map(({ key }) => <TableCell key={key} className="text-right tabular-nums">{day[key].toLocaleString()}</TableCell>)}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

/** Alerts per day in the viewer's own time zone. */
export function AlertTrends() {
  const [period, setPeriod] = useState("7");
  const [showsTable, setShowsTable] = useState(false);
  const params = { days: Number(period), timeZone: TIME_ZONE };
  const { data: days, isError } = useGetThreatTrends(params, {
    query: { queryKey: getGetThreatTrendsQueryKey(params), placeholderData: keepPreviousData },
  });
  const total = days?.reduce((sum, day) => sum + countAlerts(day), 0) ?? 0;

  return (
    <Card className="bg-card/50 border-border min-w-0">
      <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3 space-y-0">
        <div className="space-y-1.5">
          <CardTitle>Alerts per day</CardTitle>
          <CardDescription>{days ? `${total.toLocaleString()} collected, including resolved ones` : "Including resolved ones"}</CardDescription>
        </div>
        <div className="flex gap-2">
          {total > 0 && (
            <Button variant="outline" size="sm" onClick={() => setShowsTable(!showsTable)}>{showsTable ? "Show chart" : "Show table"}</Button>
          )}
          <Select value={period} onValueChange={setPeriod}>
            <SelectTrigger className="h-8 w-[130px]" aria-label="Period"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="7">Last 7 days</SelectItem>
              <SelectItem value="14">Last 14 days</SelectItem>
              <SelectItem value="30">Last 30 days</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </CardHeader>
      <CardContent>
        {!days ? (
          isError ? <p className="py-24 text-center text-sm text-muted-foreground">Could not load the alerts. Please reload the page.</p>
            : <Skeleton className="h-[270px] w-full" />
        ) : total === 0 ? (
          <p className="py-24 text-center text-sm text-muted-foreground">No alerts in this period.</p>
        ) : showsTable ? <TrendTable days={days} /> : <TrendChart days={days} />}
      </CardContent>
    </Card>
  );
}
