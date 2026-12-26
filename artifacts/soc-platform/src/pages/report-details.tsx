import { useEffect } from "react";
import { useGetReport } from "@workspace/api-client-react";
import { ArrowLeft, Printer } from "lucide-react";
import { Link, useParams } from "wouter";
import { ReportView } from "@/components/reports/report-view";
import { Button } from "@/components/ui/button";
import { formatPeriod, formatReportType } from "@/lib/report-format";

export default function ReportDetails() {
  const { id = "" } = useParams<{ id: string }>();
  const { data: report, isError } = useGetReport(id);

  // Browsers suggest the page title as the name of the PDF
  const fileName = report && `SentinelIQ ${report.type} report ${report.period}`;
  useEffect(() => {
    if (!fileName) return;
    const before = document.title;
    document.title = fileName;
    return () => { document.title = before; };
  }, [fileName]);

  return (
    <div className="mx-auto max-w-4xl space-y-6 print:max-w-none">
      <div className="flex items-center justify-between print:hidden">
        <Link href="/reports" className="flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground"><ArrowLeft className="h-4 w-4" />All reports</Link>
        {report?.content && <Button variant="outline" onClick={() => window.print()}><Printer className="mr-2 h-4 w-4" />Print or save as PDF</Button>}
      </div>
      {isError && <p className="text-muted-foreground">This report could not be loaded. It may have been deleted.</p>}
      {report && (
        <>
          <div className="space-y-1">
            <h1 className="text-3xl font-bold tracking-tight">{formatReportType(report.type)} security report</h1>
            <p>{formatPeriod(report)}</p>
            {report.content && (
              <p className="text-sm text-muted-foreground">
                Made by SentinelIQ on {new Date(report.createdAt).toLocaleString("en", { dateStyle: "long", timeStyle: "short", timeZone: report.content.timeZone })},
                time zone {report.content.timeZone}
              </p>
            )}
          </div>
          {report.content ? <ReportView type={report.type} content={report.content} />
            : <p className="text-muted-foreground">This report is empty, because it was made before SentinelIQ could fill reports. Please create a new one.</p>}
        </>
      )}
    </div>
  );
}
