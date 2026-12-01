import { KEYS } from "@shigomori/ui/lib/keys.ts";
import { useRef, useState, type ReactNode } from "react";
import { SimpleTooltip } from "@shigomori/ui/primitives/tooltip.tsx";
import { ProjectIcon } from "@/components/shared/ProjectIcon";
import { DeviceScope } from "@/hooks/remote/useHostScope";
import type { ForestItem } from "@shigomori/ui/lib/forest.ts";
import { useCommandableApi } from "@/hooks/remote/useCommandAccess";
import {
  useQuickCreateWorktree,
  wantsCreateForm,
} from "@/hooks/worktrees/useQuickCreateWorktree";
import { rankByScore } from "@shigomori/ui/lib/fuzzyMatch.ts";
import type { ProjectGroupOrder } from "@shigomori/ui/views/sidebar/projectGroupOrder.ts";
import { DeviceBadgeView } from "@shigomori/ui/views/sidebar/DeviceBadgeView.tsx";
import {
  useGroupCreator,
  useProjectGroup,
  type LiveMember,
  type ProjectGroupIcon,
} from "../ProjectGroupActions";
import type {
  ProjectListRow,
  ProjectSection,
} from "@shigomori/ui/views/sidebar/sidebarRow.ts";
import { buildCreateSections } from "./createTargets";
import {
  CreateMenuListView,
  CreateMenuView,
  CreateTargetItemView,
  NewWorktreeButtonView,
} from "@shigomori/ui/views/sidebar/inbox/NewWorktreeButtonView.tsx";

interface NewWorktreeButtonProps {
  items: readonly ForestItem[];
  order: ProjectGroupOrder;
  byOwner: boolean;
}

export function NewWorktreeButton({
  items,
  order,
  byOwner,
}: NewWorktreeButtonProps) {
  const commandableApi = useCommandableApi();
  const sections = buildCreateSections({
    items,
    order,
    byOwner,
    commandableApi,
  });
  const targets = sections.flatMap((section) => section.rows);

  const [only] = targets;
  if (only === undefined) {
    return (
      <SimpleTooltip tip="Nowhere to create a worktree yet">
        <NewWorktreeButtonView disabled />
      </SimpleTooltip>
    );
  }
  if (targets.length === 1) {
    return (
      <CreatorScope target={only}>
        {(creator) => <SingleCreateButton target={only} creator={creator} />}
      </CreatorScope>
    );
  }
  return <CreateMenu sections={sections} targets={targets} />;
}

function CreatorScope({
  target,
  children,
}: {
  target: ProjectListRow;
  children: (creator: LiveMember, icon: ProjectGroupIcon) => ReactNode;
}) {
  const { group, icon } = useProjectGroup(target);
  const creator = useGroupCreator(group, target.project.identity);
  if (creator === undefined) return null;
  return (
    <DeviceScope deviceId={creator.deviceId}>
      {children(creator, icon)}
    </DeviceScope>
  );
}

function SingleCreateButton({
  target,
  creator,
}: {
  target: ProjectListRow;
  creator: LiveMember;
}) {
  const { createFrom, isPending } = useQuickCreateWorktree();
  const where = creator.isThisDevice
    ? target.project.name
    : `${target.project.name} on ${creator.deviceLabel}`;
  return (
    <SimpleTooltip
      tip={`New worktree in ${where} (hold ${KEYS.shift} to pick a base)`}
    >
      <NewWorktreeButtonView
        pending={isPending}
        disabled={isPending}
        aria-busy={isPending}
        onClick={(event) => createFrom(event, creator.project.id)}
      />
    </SimpleTooltip>
  );
}

function CreateMenu({
  sections,
  targets,
}: {
  sections: readonly ProjectSection[];
  targets: readonly ProjectListRow[];
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  // The ref holds the lock, since keys pressed before the next render all
  // see the state as it was.
  const [creating, setCreating] = useState<string | null>(null);
  const lockedRef = useRef(false);
  const inputRef = useRef<HTMLInputElement>(null);
  // cmdk's onSelect carries no event, so the root notes the modifier on the way
  // down.
  const modifiedRef = useRef(false);
  const noteModifier = (event: React.KeyboardEvent | React.MouseEvent) => {
    if ("key" in event && event.key !== "Enter") return;
    modifiedRef.current = wantsCreateForm(event);
  };
  const pick = (
    key: string,
    create: () => Promise<boolean>,
    form: () => void,
  ) => {
    if (lockedRef.current) return;
    const modified = modifiedRef.current;
    modifiedRef.current = false;
    if (modified) {
      form();
      setOpen(false);
      return;
    }
    lockedRef.current = true;
    setCreating(key);
    void create().then((created) => {
      lockedRef.current = false;
      setCreating(null);
      if (created) setOpen(false);
    });
  };
  // One list when searching: kept under the owners, a weaker match in an
  // earlier owner would take the highlight.
  const search = query.trim();
  const shown: readonly ProjectSection[] = search
    ? [
        {
          key: "search",
          label: null,
          rows: [
            ...rankByScore(search, targets, (target) => target.project.name),
          ],
        },
      ]
    : sections;

  return (
    <CreateMenuView
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) setQuery("");
      }}
      inputRef={inputRef}
      list={
        <CreateMenuListView
          query={query}
          onQueryChange={setQuery}
          inputRef={inputRef}
          sections={shown}
          onModifier={noteModifier}
          renderRow={(target) => (
            <CreatorScope key={target.key} target={target}>
              {(creator, icon) => (
                <TargetItem
                  target={target}
                  creator={creator}
                  icon={icon}
                  creating={creating}
                  onPick={pick}
                />
              )}
            </CreatorScope>
          )}
        />
      }
    />
  );
}

function TargetItem({
  target,
  creator,
  icon,
  creating,
  onPick,
}: {
  target: ProjectListRow;
  creator: LiveMember;
  icon: ProjectGroupIcon;
  creating: string | null;
  onPick: (
    key: string,
    create: () => Promise<boolean>,
    form: () => void,
  ) => void;
}) {
  const { quickCreate, openCreateForm } = useQuickCreateWorktree();
  const { project } = creator;
  const busy = creating === target.key;
  const badge = creator.isThisDevice
    ? undefined
    : target.members.find((m) => m.device.deviceId === creator.deviceId)
        ?.device;
  const onSelect = () =>
    onPick(
      target.key,
      () => quickCreate(project.id),
      () => openCreateForm(project.id),
    );
  return (
    <CreateTargetItemView
      value={target.key}
      name={target.project.name}
      busy={busy}
      disabled={creating !== null}
      onSelect={onSelect}
      icon={<ProjectIcon {...icon} name={target.project.name} />}
      badge={badge && <DeviceBadgeView badge={badge} />}
    />
  );
}
