import type { ComplianceFramework } from "@workspace/api-client-react";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

/** Rounded down, so that 100% always means that nothing failed. null when no check applied. */
function getPassedPercent({ passed, failed }: ComplianceFramework): number | null {
  return passed + failed ? Math.floor((passed / (passed + failed)) * 100) : null;
}

interface Props {
  frameworks: ComplianceFramework[];
  onSelect: (framework: string) => void;
}

export function FrameworkTable({ frameworks, onSelect }: Props) {
  return (
    <div className="rounded-lg border border-border">
      <Table>
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            <TableHead>Framework</TableHead>
            <TableHead>Results that passed</TableHead>
            <TableHead className="text-right">Checks with a failure</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {frameworks.map((framework) => {
            const percent = getPassedPercent(framework);
            return (
              <TableRow key={framework.id}>
                <TableCell>
                  <button type="button" className="text-left font-medium hover:underline" onClick={() => onSelect(framework.id)}>{framework.name}</button>
                </TableCell>
                <TableCell>
                  {percent === null ? <span className="text-muted-foreground">No check applied</span> : (
                    <div className="flex items-center gap-3">
                      <div className="h-2 w-24 shrink-0 overflow-hidden rounded bg-muted sm:w-40" aria-hidden="true">
                        <div className="h-full rounded bg-primary" style={{ width: `${percent}%` }} />
                      </div>
                      <span className="whitespace-nowrap tabular-nums">
                        {percent}% <span className="text-muted-foreground">({framework.passed} of {framework.passed + framework.failed})</span>
                      </span>
                    </div>
                  )}
                </TableCell>
                <TableCell className="text-right tabular-nums">{framework.failedChecks} of {framework.checks}</TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </div>
  );
}
