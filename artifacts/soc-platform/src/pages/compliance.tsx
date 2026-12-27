import { useState } from "react";
import { useGetCompliance } from "@workspace/api-client-react";
import { format } from "date-fns";
import { CheckSquare } from "lucide-react";
import { FailedChecks } from "@/components/compliance/failed-checks";
import { FrameworkTable } from "@/components/compliance/framework-table";
import { Skeleton } from "@/components/ui/skeleton";

const formatTime = (value: string) => format(new Date(value), "MMM d, yyyy HH:mm");

export default function Compliance() {
  const { data, isError } = useGetCompliance();
  const [framework, setFramework] = useState("");

  return (
    <div className="space-y-6">
      <div className="space-y-1">
        <h1 className="text-3xl font-bold tracking-tight">Compliance</h1>
        <p className="max-w-3xl text-sm text-muted-foreground">
          Wazuh checks the settings of your computers and names the requirements each check relates to. This covers only a
          small, technical part of a framework. A high result does not mean that you comply with it.
        </p>
      </div>
      {isError ? <p className="text-sm text-muted-foreground">Could not load the results. Please reload the page.</p>
        : !data ? <Skeleton className="h-64 w-full" />
        : data.checkedComputers === 0 ? (
          <div className="flex flex-col items-center gap-3 py-24 text-center text-muted-foreground">
            <CheckSquare className="h-10 w-10 opacity-30" aria-hidden="true" />
            <p className="font-medium text-foreground">No results yet</p>
            <p className="max-w-md text-sm">
              Results appear after Wazuh has checked a computer and SentinelIQ has synced. An admin can check the Wazuh
              connection under Settings.
            </p>
          </div>
        ) : (
          <>
            <p className="text-sm">
              {data.checkedComputers} of {data.computers} {data.computers === 1 ? "computer has" : "computers have"} results.
              {data.latestScanAt && ` Latest check: ${formatTime(data.latestScanAt)}.`}
              {data.oldestScanAt && data.oldestScanAt !== data.latestScanAt && ` Oldest: ${formatTime(data.oldestScanAt)}.`}
            </p>
            <FrameworkTable frameworks={data.frameworks} onSelect={setFramework} />
            <FailedChecks key={framework} frameworks={data.frameworks} framework={framework} onFrameworkChange={setFramework} />
          </>
        )}
    </div>
  );
}
