import { ArrowRight, Check } from "lucide-react";
import type { ReactNode } from "react";
import { RadioGroup } from "@base-ui/react/radio-group";
import type {
  SyncPullWorktreeResult,
  SyncSourceFate,
} from "@shigomori/contracts/modules/sync";
import {
  errorMessageOf,
  isCommandRefusedError,
} from "@shigomori/contracts/errors";
import { Button } from "../../../primitives/button.tsx";
import { Chip } from "../../../primitives/chip-button.tsx";
import { OptionCard } from "../../../primitives/option-card.tsx";
import { SectionHeading } from "../../../primitives/section-heading.tsx";
import { InlineError } from "../../../primitives/inline-error.tsx";
import { peerReadOnlyNote } from "../../../lib/commandAccessCopy.ts";
import { pluralize } from "@shigomori/contracts/words";
import { DialogBody, DialogFooter } from "../../../primitives/dialog.tsx";
import type { Landing } from "../flow/pullSteps.ts";
import { SimpleTooltip } from "../../../primitives/tooltip.tsx";

const CHOICES: {
  key: SyncSourceFate;
  title: string;
  body: (source: string, ignored: number | null) => string;
}[] = [
  {
    key: "keep",
    title: "Keep it",
    body: () => "Both devices keep a checkout of this branch.",
  },
  {
    key: "shelve",
    title: "Shelve it",
    body: () => "Hidden from its sidebar, files kept. Unshelve any time.",
  },
  {
    key: "teardown",
    title: "Tear it down",
    body: (source, ignored) =>
      `Runs teardown and deletes it from ${source} for good${
        ignored === null
          ? ", along with any ignored files that stayed there"
          : ignored > 0
            ? `, with ${pluralize(ignored, "ignored file")} that stayed there`
            : ""
      }.`,
  },
];

export function SourceFateView({
  sourceDeviceLabel,
  choice,
  onChoose,
}: {
  sourceDeviceLabel: string;
  choice: SyncSourceFate;
  onChoose: (choice: SyncSourceFate) => void;
}) {
  return (
    <section className="space-y-2">
      <SectionHeading>
        Once it lands, the copy on {sourceDeviceLabel}
      </SectionHeading>
      <RadioGroup
        value={choice}
        onValueChange={onChoose}
        aria-label={`What to do with the copy on ${sourceDeviceLabel} once it lands`}
        className="grid gap-2"
      >
        {CHOICES.map((entry) => (
          <OptionCard
            key={entry.key}
            value={entry.key}
            title={<span className="font-medium">{entry.title}</span>}
            detail={entry.body(sourceDeviceLabel, null)}
          />
        ))}
      </RadioGroup>
    </section>
  );
}

const FINISH_LABEL: Record<SyncSourceFate, string> = {
  keep: "Keep and finish",
  shelve: "Shelve and finish",
  teardown: "Tear down and finish",
};

export function TransplantFinishView({
  result,
  path,
  sourceDeviceLabel,
  thisDeviceLabel,
  landing,
  choice,
  onChoose,
  staying,
  error,
  kept,
  pending,
  armed,
  onClose,
  onOpen,
  onFinish,
}: {
  result: SyncPullWorktreeResult;
  path: ReactNode;
  sourceDeviceLabel: string;
  thisDeviceLabel: string;
  landing: Landing;
  choice: SyncSourceFate;
  onChoose: (choice: SyncSourceFate) => void;
  staying: number | null;
  error: Error | null;
  kept: string | null;
  pending: boolean;
  armed: boolean;
  onClose: () => void;
  onOpen: () => void;
  onFinish: () => void;
}) {
  const { here } = landing;
  const filesCrossed = result.files?.crossed === true;
  const stranded = result.captured && !result.dirtyApplied;
  const branch = result.worktree.branch;
  return (
    <>
      <DialogBody>
        <div className="flex flex-col gap-5">
          <section className="space-y-2">
            <SectionHeading>Ready on {thisDeviceLabel}</SectionHeading>
            <div className="flex flex-wrap items-center gap-3 rounded-lg bg-emerald-500/10 p-3">
              <span
                aria-hidden
                className="flex size-8 shrink-0 items-center justify-center rounded-full bg-emerald-500 text-background"
              >
                <Check className="size-4" />
              </span>
              <div className="min-w-0 flex-1 basis-64 space-y-1.5">
                <SimpleTooltip whenTruncated tip={branch}>
                  <p className="truncate font-mono text-sm font-semibold">
                    {branch}
                  </p>
                </SimpleTooltip>
                {path}
                <div className="flex flex-wrap gap-1.5">
                  {result.captured ? (
                    result.dirtyApplied ? (
                      <Chip>changes re-applied</Chip>
                    ) : (
                      <Chip className="text-amber-700 dark:text-amber-300">
                        changes stayed on {sourceDeviceLabel}
                      </Chip>
                    )
                  ) : (
                    <Chip>clean tree</Chip>
                  )}
                  {result.files !== undefined &&
                    (result.files.crossed ? (
                      <Chip>ignored files {here}</Chip>
                    ) : (
                      <Chip className="text-amber-700 dark:text-amber-300">
                        ignored files stayed on {sourceDeviceLabel}
                      </Chip>
                    ))}
                </div>
              </div>
              <Button size="sm" onClick={onOpen} className="shrink-0">
                Open {here}
                <ArrowRight />
              </Button>
            </div>
            {stranded && (
              <p className="text-xs text-muted-foreground">
                The uncommitted changes couldn&apos;t be applied {here}. They
                are still on {sourceDeviceLabel}, and the capture is parked{" "}
                {here} for <span className="font-mono">sm dirty apply</span>.
              </p>
            )}
            {result.files !== undefined && !filesCrossed && (
              <p className="text-xs text-muted-foreground">
                The ignored files couldn&apos;t be brought over
                {result.files.error ? `: ${result.files.error}` : ""}. They are
                still on {sourceDeviceLabel}.
              </p>
            )}
          </section>

          <section className="space-y-2">
            <SectionHeading>
              The copy still on {sourceDeviceLabel}
            </SectionHeading>
            <RadioGroup
              value={choice}
              onValueChange={onChoose}
              aria-label={`What to do with the copy on ${sourceDeviceLabel}`}
              className="grid gap-2 @min-[40rem]:grid-cols-3"
            >
              {CHOICES.map((entry) => {
                const off = entry.key === "teardown" && stranded;
                return (
                  <OptionCard
                    key={entry.key}
                    value={entry.key}
                    disabled={off}
                    title={<span className="font-medium">{entry.title}</span>}
                    detail={
                      off
                        ? "Off while the changes only exist there."
                        : entry.body(sourceDeviceLabel, staying)
                    }
                  />
                );
              })}
            </RadioGroup>
          </section>

          {error !== null ? (
            isCommandRefusedError(error) ? (
              <p className="text-xs text-destructive select-text">
                {peerReadOnlyNote(sourceDeviceLabel)}
              </p>
            ) : (
              <InlineError
                message={errorMessageOf(error)}
                title={`Couldn't finish on ${sourceDeviceLabel}`}
                multiline
                className="text-xs text-destructive"
              />
            )
          ) : (
            kept !== null && (
              <InlineError
                message={`The copy on ${sourceDeviceLabel} stayed: ${kept}`}
                title={`Couldn't tear down the copy on ${sourceDeviceLabel}`}
                multiline
                className="text-xs text-destructive"
              />
            )
          )}
        </div>
      </DialogBody>

      <DialogFooter
        note={`You can change this later from the worktree's page on ${sourceDeviceLabel}.`}
      >
        <Button variant="ghost" size="sm" onClick={onClose} disabled={pending}>
          Decide later
        </Button>
        <Button
          size="sm"
          variant={choice === "teardown" ? "destructive" : "default"}
          aria-pressed={choice === "teardown" ? armed : undefined}
          disabled={pending}
          onClick={onFinish}
        >
          {pending
            ? "Finishing…"
            : armed && choice === "teardown"
              ? "Click again to confirm"
              : FINISH_LABEL[choice]}
        </Button>
      </DialogFooter>
    </>
  );
}
