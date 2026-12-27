import { useState } from "react";
import { keepPreviousData } from "@tanstack/react-query";
import { getListFailedChecksQueryKey, useListFailedChecks, type ComplianceFramework, type FailedCheck } from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { CheckDetails } from "./check-details";

const PAGE_SIZE = 25;
const ALL = "all";

interface Props {
  frameworks: ComplianceFramework[];
  /** Empty for all frameworks */
  framework: string;
  onFrameworkChange: (framework: string) => void;
}

/** Give it a key per framework, so that it starts on the first page again. */
export function FailedChecks({ frameworks, framework, onFrameworkChange }: Props) {
  const [page, setPage] = useState(0);
  const [selected, setSelected] = useState<FailedCheck | null>(null);
  const params = { limit: PAGE_SIZE, offset: page * PAGE_SIZE, ...(framework && { framework }) };
  const { data, isError } = useListFailedChecks(params, { query: { queryKey: getListFailedChecksQueryKey(params), placeholderData: keepPreviousData } });
  const total = data?.total ?? 0;

  return (
    <section className="space-y-3" aria-labelledby="failed-checks">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="failed-checks" className="text-lg font-semibold">Failed checks</h2>
        <Select value={framework || ALL} onValueChange={(value) => onFrameworkChange(value === ALL ? "" : value)}>
          <SelectTrigger className="w-[220px]" aria-label="Framework"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>All frameworks</SelectItem>
            {frameworks.map(({ id, name }) => <SelectItem key={id} value={id}>{name}</SelectItem>)}
          </SelectContent>
        </Select>
      </div>
      {isError ? <p className="text-sm text-muted-foreground">Could not load the failed checks. Please reload the page.</p>
        : !data ? <Skeleton className="h-40 w-full" />
        : total === 0 ? <p className="py-8 text-center text-sm text-muted-foreground">No failed checks.</p>
        : (
          <div className="rounded-lg border border-border">
            <Table>
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead>Check</TableHead>
                  <TableHead className="w-28 text-right">Failed on</TableHead>
                  <TableHead className="w-28 text-right">Passed on</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.items.map((check) => (
                  <TableRow key={check.id}>
                    <TableCell>
                      <button type="button" className="text-left hover:underline" onClick={() => setSelected(check)}>{check.title}</button>
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{check.failed}</TableCell>
                    <TableCell className="text-right tabular-nums text-muted-foreground">{check.passed}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      {(total > PAGE_SIZE || page > 0) && (
        <div className="flex items-center justify-between text-sm text-muted-foreground">
          <span>{Math.min(page * PAGE_SIZE + 1, total)}–{Math.min((page + 1) * PAGE_SIZE, total)} of {total}</span>
          <div className="flex gap-2">
            <Button variant="outline" size="sm" disabled={page === 0} onClick={() => setPage(page - 1)}>Previous</Button>
            <Button variant="outline" size="sm" disabled={(page + 1) * PAGE_SIZE >= total} onClick={() => setPage(page + 1)}>Next</Button>
          </div>
        </div>
      )}
      <CheckDetails check={selected} onClose={() => setSelected(null)} />
    </section>
  );
}
