import { noMatch } from "@shigomori/contracts/words";
import {
  useEffect,
  useEffectEvent,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import { useParams } from "@tanstack/react-router";
import { ModalShell } from "@shigomori/ui/primitives/modal-shell.tsx";
import { ProjectIcon } from "@/components/shared/ProjectIcon";
import { useForestSources } from "@/components/sidebar/forestSources";
import { worktreeRowKey } from "@shigomori/ui/lib/forest.ts";
import { useLauncherForProject } from "@/hooks/launchers/useLaunchers";
import { useLaunchShortcuts } from "@/hooks/launchers/useLaunchShortcuts";
import { useDebouncedValue } from "@/hooks/ui/useDebouncedValue";
import { useNow } from "@shigomori/ui/hooks/useNow.ts";
import { useOverlays } from "@/hooks/ui/useOverlays";
import { useQuickCreateWorktree } from "@/hooks/worktrees/useQuickCreateWorktree";
import { useWarmWorktreePage } from "@/hooks/worktrees/useWarmWorktreePage";
import { useWorktreeNav } from "@/hooks/worktrees/useWorktreeNav";
import { isMac } from "@shigomori/ui/lib/platform.ts";
import { useBinding, useKeymapAction } from "@/hooks/ui/useKeymap";
import { isEditableTarget, isOverlayOpen } from "@/lib/dom";
import { useHasLocalHost } from "@/lib/localHost";
import { readWorktreeVisits, recordWorktreeVisit } from "@/lib/recentWorktrees";
import { scoreFields } from "@shigomori/ui/lib/fuzzyMatch.ts";
import { newBranchName } from "@shigomori/contracts/git/branches";
import {
  buildPaletteEntries,
  createTargets,
  initialPaletteKey,
  isProjectSource,
  leadingCount,
  pageFields,
  projectNames,
  rankPaletteEntries,
  rankPalettePages,
  rankPaletteProjects,
} from "@shigomori/ui/views/palette/buildPaletteEntries.ts";
import {
  PaletteGroupView,
  PaletteItemView,
} from "@shigomori/ui/views/palette/PaletteItemView.tsx";
import { PaletteRowContent } from "./PaletteRows";
import type { PaletteRow } from "@shigomori/ui/views/palette/paletteEntries.ts";
import { PaletteVerbs, type GoTo, type PaletteActions } from "./PaletteVerbs";
import { usePalettePages } from "./usePalettePages";
import {
  PaletteDialogView,
  PickedChipView,
} from "@shigomori/ui/views/palette/WorktreePaletteView.tsx";
import { useApi } from "@/lib/runtime/pageApi";

export function WorktreePalette() {
  const api = useApi();
  const { paletteOpen: open, setPaletteOpen: setOpen } = useOverlays();
  const { deviceId, projectId, worktreeId } = useParams({
    strict: false,
  }) as {
    deviceId?: string;
    projectId?: string;
    worktreeId?: string;
  };
  const pageKey =
    worktreeId === undefined || deviceId === undefined
      ? undefined
      : worktreeRowKey(
          { deviceId, isThisDevice: deviceId === api.deviceId },
          worktreeId,
        );

  useEffect(() => {
    if (pageKey !== undefined) recordWorktreeVisit(pageKey);
  }, [pageKey]);

  const returnFocus = useRef<Element | null>(null);
  useEffect(() => {
    if (open) return;
    const previous = returnFocus.current;
    returnFocus.current = null;
    if (previous instanceof HTMLElement) previous.focus();
  }, [open]);

  // On macOS, skip Ctrl+K in editable targets (kill-line) while still allowing
  // it to close.
  useKeymapAction(
    "palette",
    (e) => {
      const twin = isMac && !e.metaKey && e.ctrlKey;
      if (!open && twin && isEditableTarget(e.target)) return false;
      if (!open && isOverlayOpen()) return false;
      if (!open) returnFocus.current = document.activeElement;
      setOpen(!open);
    },
    { overOverlays: true },
  );

  if (!open) return null;
  return (
    <PaletteDialog
      pageKey={pageKey}
      pageProjectId={deviceId === api.deviceId ? projectId : undefined}
      onClose={() => setOpen(false)}
    />
  );
}

const GROUP_HEADINGS: Record<PaletteRow["kind"], string> = {
  worktree: "Worktrees",
  project: "Projects",
  page: "Pages",
  create: "Create",
};

function PaletteDialog({
  pageKey,
  pageProjectId,
  onClose,
}: {
  pageKey: string | undefined;
  pageProjectId: string | undefined;
  onClose: () => void;
}) {
  const hasLocalHost = useHasLocalHost();
  const [query, setQuery] = useState("");
  const changesKeys = useBinding("paletteChanges");
  const paletteKeys = useBinding("palette");
  const [picked, setPicked] = useState<{
    row: PaletteRow;
    query: string;
  } | null>(null);
  const [visits] = useState(readWorktreeVisits);
  const { toPageOn } = useWorktreeNav();
  const { quickCreate, openCreateForm } = useQuickCreateWorktree();
  const [creating, setCreating] = useState<{ branch?: string } | null>(null);
  const now = useNow();

  const {
    projects,
    items,
    mirrors,
    deviceBadges,
    hiddenPrefixes,
    allowAgentWorking,
  } = useForestSources();
  const pages = usePalettePages();
  const { entries, entryKeyOf } = buildPaletteEntries({
    items,
    mirrors,
    deviceBadges,
    hiddenPrefixes,
    allowAgentWorking,
    visits,
  });

  const rowsFor = (listQuery: string): PaletteRow[] => {
    const shown = rankPaletteEntries(listQuery, entries);
    const worktreeRows: PaletteRow[] = shown.map((entry) => ({
      kind: "worktree",
      key: entry.key,
      entry,
    }));
    if (!listQuery) return worktreeRows;
    const named = rankPaletteProjects(listQuery, entries, items);
    const projectRows: PaletteRow[] = named.map((item) => ({
      kind: "project",
      key: item.key,
      item,
    }));
    const leading = leadingCount(
      listQuery,
      named,
      (item) => projectNames(item.project),
      shown,
    );
    const namedPages = rankPalettePages(listQuery, pages);
    const pageRows: PaletteRow[] = namedPages.map((page) => ({
      kind: "page",
      key: page.key,
      page,
    }));
    const leadingPages = leadingCount(listQuery, namedPages, pageFields, shown);
    const namedScore = (row: PaletteRow) =>
      scoreFields(
        listQuery,
        row.kind === "project"
          ? projectNames(row.item.project)
          : row.kind === "page"
            ? pageFields(row.page)
            : [],
      );
    const rows = [
      ...[
        ...projectRows.slice(0, leading),
        ...pageRows.slice(0, leadingPages),
      ].toSorted((a, b) => namedScore(b) - namedScore(a)),
      ...worktreeRows,
      ...projectRows.slice(leading),
      ...pageRows.slice(leadingPages),
    ];
    if (isProjectSource(listQuery)) return rows;
    const branch = newBranchName(listQuery);
    const [target, ...others] = hasLocalHost
      ? createTargets(projects, shown, entries, pageProjectId)
      : [];
    const isQuery = (name: string | undefined) =>
      name?.toLowerCase() === listQuery.toLowerCase();
    if (
      branch &&
      target &&
      !named.some((item) => projectNames(item.project).some(isQuery)) &&
      !namedPages.some((page) => pageFields(page).some(isQuery)) &&
      !entries.some(
        (e) =>
          (!e.device && e.worktree.branch === branch) ||
          isQuery(e.device?.label),
      )
    ) {
      rows.push({
        kind: "create",
        key: "create",
        branch,
        targets: [target, ...others],
      });
    }
    return rows;
  };

  const listQuery = (picked?.query ?? query).trim();
  const rows = rowsFor(listQuery);
  const [highlighted, setHighlighted] = useState(() =>
    initialPaletteKey(
      rankPaletteEntries("", entries),
      pageKey && entryKeyOf(pageKey),
    ),
  );
  const current = rows.find((row) => row.key === highlighted) ?? rows[0];
  const paneRow = picked
    ? (rows.find((row) => row.key === picked.row.key) ?? picked.row)
    : current;
  const settledKey = useDebouncedValue(paneRow?.key, 150);
  const paneSettled = picked !== null || settledKey === paneRow?.key;
  const warm = useWarmWorktreePage();
  const resting =
    paneSettled && paneRow?.kind === "worktree" ? paneRow.entry : null;
  const warmResting = useEffectEvent(() => {
    if (resting) {
      warm(resting.device?.deviceId, resting.worktree);
    }
  });
  useEffect(() => warmResting(), [resting?.key]);

  // Held here rather than in PaletteVerbs (which remounts per row) so arrowing
  // does not churn shortcuts.
  const launchTarget =
    hasLocalHost && paneRow?.kind === "worktree" && !paneRow.entry.device
      ? paneRow.entry.worktree
      : undefined;
  const { data: launcherData } = useLauncherForProject(
    launchTarget?.projectId ?? null,
  );
  const launchers = launchTarget ? launcherData?.entries : undefined;
  useLaunchShortcuts(launchTarget, launchers, onClose);

  const go: GoTo = (entry, page, extra = {}) => {
    onClose();
    toPageOn(entry.deviceId, page, {
      projectId: entry.worktree.projectId,
      worktreeId: entry.worktree.id,
      ...extra,
    });
  };

  const actions: PaletteActions = {
    go,
    close: onClose,
    create: (projectId, branch) => {
      if (creating) return;
      setCreating({ branch });
      void quickCreate(projectId, branch).then((created) => {
        if (created) onClose();
        else setCreating(null);
      });
    },
    openCreateForm: (projectId, deviceId) => {
      onClose();
      openCreateForm(projectId, deviceId);
    },
    openPage: (page) => {
      onClose();
      page.open();
    },
  };

  const enter = (row: PaletteRow) => {
    switch (row.kind) {
      case "worktree":
        return go(row.entry, "detail");
      case "project": {
        const { lead, project, deviceId } = row.item;
        return lead
          ? go(lead, "detail")
          : actions.openCreateForm(project.id, deviceId);
      }
      case "page":
        return actions.openPage(row.page);
      case "create":
        return actions.create(row.targets[0].id, row.branch);
    }
  };

  const pick = (row: PaletteRow) => {
    setPicked({ row, query });
    setQuery("");
    setHighlighted("");
  };

  const back = (key?: string) => {
    setQuery(picked?.query ?? "");
    setPicked(null);
    setHighlighted(key ?? picked?.row.key ?? "");
  };

  const onQueryChange = (next: string) => {
    setQuery(next);
    if (!picked) setHighlighted(rowsFor(next.trim())[0]?.key ?? "");
  };

  const onInputKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    // Handle here because cmdk consumes Ctrl+K as Up before the window listener
    // sees it.
    if (
      !e.repeat &&
      !e.nativeEvent.isComposing &&
      paletteKeys.chord.mod &&
      paletteKeys.matches(e)
    ) {
      e.preventDefault();
      onClose();
      return;
    }
    if (picked) {
      const atStart = e.currentTarget.selectionEnd === 0;
      if (
        (e.key === "Backspace" && query === "") ||
        (e.key === "ArrowLeft" && atStart)
      ) {
        e.preventDefault();
        back();
      } else if (e.key === "Tab") {
        // Prevent Tab from leaving the modal since ModalShell does not trap
        // focus.
        e.preventDefault();
      }
      return;
    }
    if (!current) return;
    const atEnd = e.currentTarget.selectionStart === query.length;
    if (changesKeys.matches(e)) {
      // Prevent Mod+Enter from falling through to cmdk as a plain Enter on
      // non-worktree rows.
      e.preventDefault();
      e.stopPropagation();
      if (current.kind === "worktree") go(current.entry, "diff");
    } else if (e.key === "Tab" || (e.key === "ArrowRight" && atEnd)) {
      e.preventDefault();
      pick(current);
    }
  };

  const onEscape = () => {
    if (picked) back();
    else if (query) onQueryChange("");
    else onClose();
  };

  const groups: { heading: string; rows: PaletteRow[] }[] = [];
  for (const row of rows) {
    const heading = GROUP_HEADINGS[row.kind];
    const last = groups.at(-1);
    if (last?.heading === heading) last.rows.push(row);
    else groups.push({ heading, rows: [row] });
  }
  const listItems = (list: PaletteRow[]) =>
    list.map((row) => (
      <PaletteItemView
        key={row.key}
        value={row.key}
        selected={picked?.row.key === row.key}
        onSelect={() => (picked ? back(row.key) : enter(row))}
      >
        <PaletteRowContent
          row={row}
          query={listQuery}
          now={now}
          creating={row.kind === "create" && creating?.branch === row.branch}
        />
      </PaletteItemView>
    ));

  return (
    <ModalShell
      label="Command palette"
      still
      onClose={onClose}
      onEscape={onEscape}
      popoverClassName="h-full max-w-3xl"
    >
      <PaletteDialogView
        picked={picked !== null}
        highlighted={highlighted}
        onHighlight={setHighlighted}
        chip={
          picked && (
            <PickedChipView
              row={picked.row}
              icon={
                picked.row.kind === "worktree" && (
                  <ProjectIcon
                    projectId={picked.row.entry.worktree.projectId}
                    name={picked.row.entry.project.name}
                    deviceId={picked.row.entry.deviceId}
                    className="size-3"
                  />
                )
              }
              onBack={() => back()}
            />
          )
        }
        query={query}
        onQueryChange={onQueryChange}
        onInputKeyDown={onInputKeyDown}
        list={
          groups.length > 1
            ? groups.map((group) => (
                // Headings can repeat above and below worktrees, so key by the
                // first row.
                <PaletteGroupView
                  key={group.rows[0]?.key}
                  heading={group.heading}
                >
                  {listItems(group.rows)}
                </PaletteGroupView>
              ))
            : listItems(rows)
        }
        emptyList={
          entries.length === 0 ? "No worktrees yet." : noMatch("worktrees")
        }
        verbs={
          paneRow && (
            <PaletteVerbs
              key={paneRow.key}
              row={paneRow}
              query={picked ? query.trim() : ""}
              actions={actions}
              launchers={launchers}
              settled={paneSettled}
            />
          )
        }
        current={current?.kind}
        changesKeys={changesKeys.label}
      />
    </ModalShell>
  );
}
