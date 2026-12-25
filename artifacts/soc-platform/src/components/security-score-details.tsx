import type { SecurityScore } from "@workspace/api-client-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

export function SecurityScoreDetails({ score }: { score: SecurityScore }) {
  return (
    <Card className="bg-card/50 border-border">
      <CardHeader>
        <CardTitle className="text-lg">How the security score is worked out</CardTitle>
        <CardDescription>
          It starts at 100 and loses points for each problem below, depending on how many of your {score.totalComputers} computers
          have it. It is a rough guide by SentinelIQ, not a recognized standard.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Problem</TableHead>
              <TableHead className="text-right">Computers</TableHead>
              <TableHead className="text-right">Points lost</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {score.factors.map((factor) => (
              <TableRow key={factor.label}>
                <TableCell>{factor.label}</TableCell>
                <TableCell className="text-right">{factor.computers}</TableCell>
                <TableCell className="text-right whitespace-nowrap">{factor.pointsLost} of {factor.maxPoints}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  );
}
