import type { ReactNode } from "react";
import { Plus, X } from "lucide-react";
import { normalizeRelPath } from "@shigomori/contracts/git/gitPaths";
import {
  BRING_PATHS_LIMIT,
  bringRulesRoom,
  MIRROR_IGNORES_LIMIT,
} from "@shigomori/contracts/mirrorIgnores";
import type { SyncIgnoredPathsResult } from "@shigomori/contracts/modules/sync";
import { Button } from "../../../primitives/button.tsx";
import { MaterialIcon } from "../../../primitives/material-icon.tsx";
import { SectionHeading } from "../../../primitives/section-heading.tsx";
import { SegmentedControl } from "../../../primitives/segmented-control.tsx";
import { SimpleTooltip } from "../../../primitives/tooltip.tsx";
import { withToggled } from "../../../lib/toggleSet.ts";
import { cn } from "../../../lib/utils.ts";
import { CARD, CARD_NOTE, CardSkeletonView } from "./FlowChromeView.tsx";
import {
  exceptionsOf,
  type IgnoreBase,
  type IgnoreSelection,
} from "@shigomori/contracts/leaveOutRule";
import { IconButton } from "../../../primitives/icon-button.tsx";

const IGNORE_BASE_COPY = {
  everything: {
    label: "Nothing",
    tip: "Copy every file, gitignored ones included",
    add: "Leave something out",
    lead: "Except these, which are left out:",
    action: "Leave out",
    done: "Left out",
  },
  gitignored: {
    label: "Gitignored",
    tip: "Skip whatever .gitignore matches",
    add: "Bring something anyway",
    lead: "Except these, which are brought anyway:",
    action: "Bring",
    done: "Brought",
  },
} as const satisfies Record<IgnoreBase, unknown>;

const OPTIONS = (Object.keys(IGNORE_BASE_COPY) as IgnoreBase[]).map((base) => ({
  value: base,
  label: IGNORE_BASE_COPY[base].label,
  tip: IGNORE_BASE_COPY[base].tip,
}));

export type IgnoredPaths = {
  readonly data: SyncIgnoredPathsResult | undefined;
  readonly isPending: boolean;
  readonly isError: boolean;
  readonly unavailable?: string;
};

export function leaveOutEdit(
  value: IgnoreSelection,
  onChange: (next: IgnoreSelection) => void,
) {
  const bringing = value.base === "gitignored";
  const excepted = exceptionsOf(value);
  return {
    bringing,
    excepted,
    copy: IGNORE_BASE_COPY[value.base],
    full: bringing && excepted.size >= BRING_PATHS_LIMIT,
    toggle: (path: string) =>
      onChange({
        ...value,
        [bringing ? "brought" : "leftOut"]: withToggled(path)(
          new Set(excepted),
        ),
      }),
  };
}

export function LeaveOutPickerView({
  value,
  onChange,
  ignored,
  disabled = false,
  note,
  children,
  onBrowse,
  browser,
}: {
  value: IgnoreSelection;
  onChange: (next: IgnoreSelection) => void;
  ignored: IgnoredPaths;
  disabled?: boolean;
  note?: ReactNode;
  children?: ReactNode;
  onBrowse: () => void;
  browser: ReactNode;
}) {
  const { bringing, excepted, copy, toggle } = leaveOutEdit(value, onChange);
  const chosen = [...excepted].toSorted();
  return (
    <section className="space-y-2">
      <div className="flex items-center justify-between gap-3">
        <SectionHeading>Leave out</SectionHeading>
        <SegmentedControl
          aria-label="What to leave out"
          value={value.base}
          onChange={(base) => onChange({ ...value, base })}
          disabled={disabled}
          options={OPTIONS}
          optionClassName="px-2.5 py-0.5 text-2xs"
        />
      </div>
      {note !== undefined && (
        <p className="text-xs text-muted-foreground">{note}</p>
      )}
      {bringing && <IgnoredList ignored={ignored} brought={excepted} />}
      {(chosen.length > 0 || !disabled) && (
        <div className="space-y-1.5">
          {chosen.length > 0 && (
            <p className="text-xs text-muted-foreground">{copy.lead}</p>
          )}
          {chosen.map((path) => (
            <ChosenRow
              key={path}
              path={path}
              disabled={disabled}
              onRemove={() => toggle(path)}
            />
          ))}
          {!disabled && (
            <Button variant="ghost" size="sm" onClick={onBrowse}>
              <Plus />
              {copy.add}
            </Button>
          )}
        </div>
      )}
      {children}
      {browser}
    </section>
  );
}

export function LeaveOutTrailingView({
  picked,
  ignored,
  unreachable,
  full,
  copy,
  onPick,
}: {
  picked: boolean;
  ignored: boolean;
  unreachable: boolean;
  full: boolean;
  copy: { action: string; done: string };
  onPick: () => void;
}) {
  if (picked) {
    return (
      <span className="px-2 text-2xs text-muted-foreground">{copy.done}</span>
    );
  }
  const why: [string, string] | null = unreachable
    ? [
        "in ignored folder",
        "This is inside an ignored folder. Bring the whole folder instead.",
      ]
    : !ignored
      ? [
          "tracked",
          "Git tracks this, so it is always copied. Only ignored files and folders can be picked.",
        ]
      : full
        ? [
            "limit reached",
            `You can bring up to ${BRING_PATHS_LIMIT} paths. Bring a parent folder instead, or remove one.`,
          ]
        : null;
  if (why !== null) {
    return (
      <SimpleTooltip tip={why[1]}>
        <span className="px-2 text-2xs text-muted-foreground/70">{why[0]}</span>
      </SimpleTooltip>
    );
  }
  return (
    <div
      className="inline-flex items-center"
      onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => e.stopPropagation()}
      role="presentation"
    >
      <Button type="button" variant="outline" size="xs" onClick={onPick}>
        {copy.action}
      </Button>
    </div>
  );
}

function IgnoredList({
  ignored,
  brought,
}: {
  ignored: IgnoredPaths;
  brought: ReadonlySet<string>;
}) {
  if (ignored.unavailable !== undefined) {
    return <p className={CARD_NOTE}>{ignored.unavailable}</p>;
  }
  if (ignored.isPending) return <CardSkeletonView />;
  if (ignored.isError) {
    return <p className={CARD_NOTE}>Couldn't list the ignored files.</p>;
  }
  const listed = ignored.data?.paths ?? [];
  const paths = listed.filter((path) => !brought.has(normalizeRelPath(path)));
  // Count brought paths against the listed page when complete. Past the cap,
  // assume all apply.
  const allListed = (ignored.data?.total ?? 0) <= listed.length;
  const broughtHere = allListed ? listed.length - paths.length : brought.size;
  const total = Math.max(0, (ignored.data?.total ?? 0) - broughtHere);
  const rules = ignored.data?.patterns.length ?? 0;
  // At the cap, the wire response may already have truncated the rules list.
  const room = bringRulesRoom(brought.size);
  const cut = brought.size > 0 ? rules > room : rules >= MIRROR_IGNORES_LIMIT;
  const longest = Math.min(
    28,
    Math.max(12, ...paths.map((path) => path.length)),
  );
  return (
    <>
      {total === 0 ? (
        <p className={CARD_NOTE}>
          {broughtHere > 0
            ? "Every ignored path is being brought."
            : "No ignored files here yet."}
        </p>
      ) : (
        <ul
          className={cn(CARD, "gap-x-4 font-mono text-xs")}
          style={{ columnWidth: `${longest}ch` }}
        >
          {paths.map((path) => (
            <SimpleTooltip whenTruncated key={path} tip={path}>
              <li className="truncate py-0.5">{path}</li>
            </SimpleTooltip>
          ))}
          {total > paths.length && (
            <li className="py-0.5 text-muted-foreground [column-span:all]">
              and {total - paths.length} more
            </li>
          )}
        </ul>
      )}
      {cut && (
        <p className="text-xs text-muted-foreground">
          Only the first {Math.min(room, MIRROR_IGNORES_LIMIT)} gitignore rules
          apply.
        </p>
      )}
    </>
  );
}

function ChosenRow({
  path,
  disabled,
  onRemove,
}: {
  path: string;
  disabled: boolean;
  onRemove: () => void;
}) {
  const basename = path.split("/").pop() ?? path;
  return (
    <div className="flex items-center gap-2 rounded-md border border-border bg-card px-3 py-1.5">
      <MaterialIcon kind="file" name={basename} className="size-4" />
      <SimpleTooltip whenTruncated tip={path}>
        <span className="min-w-0 flex-1 truncate font-mono text-xs">
          {path}
        </span>
      </SimpleTooltip>
      {!disabled && (
        <IconButton
          onClick={onRemove}
          aria-label={`Remove ${path}`}
          tone="destructive"
        >
          <X className="size-3.5" />
        </IconButton>
      )}
    </div>
  );
}
