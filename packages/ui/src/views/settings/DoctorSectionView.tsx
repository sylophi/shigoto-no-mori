import type { ReactNode } from "react";
import type { DoctorReport } from "@shigomori/contracts/modules/cli";
import { Stethoscope } from "lucide-react";
import { Button } from "../../primitives/button.tsx";
import { RelativeDate } from "../../primitives/relative-date.tsx";
import { SectionIntro } from "../../primitives/section-heading.tsx";
import { StatusDot } from "../../primitives/status-dot.tsx";
import { summaryLabel, summaryTone } from "./DoctorDialogView.tsx";

export function DoctorSectionView({
  remote,
  report,
  checkedAt,
  onRun,
  dialog,
}: {
  // Only this machine runs its check daily.
  remote: boolean;
  report: DoctorReport | undefined;
  checkedAt: number;
  onRun: () => void;
  dialog: ReactNode;
}) {
  return (
    <section className="space-y-3">
      <SectionIntro title="Health check">
        Checks this machine&apos;s install, its data folder and every project,
        the same as <span className="font-mono">sm doctor</span> in a terminal.
        {remote ? " " : " The app runs it once a day. "}
        Nothing changes unless you repair.
      </SectionIntro>
      <div className="flex flex-wrap items-center gap-3">
        <Button variant="outline" size="sm" onClick={onRun}>
          <Stethoscope />
          Run health check
        </Button>
        {report && (
          <StatusDot
            tone={summaryTone(report)}
            label={
              <span className="text-xs text-muted-foreground">
                Last check{" "}
                <RelativeDate date={new Date(checkedAt).toISOString()} />:{" "}
                {summaryLabel(report)}
              </span>
            }
          />
        )}
      </div>
      {dialog}
    </section>
  );
}
