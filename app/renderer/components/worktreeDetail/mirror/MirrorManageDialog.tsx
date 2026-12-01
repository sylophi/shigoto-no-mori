import { useState } from "react";
import type { MirrorSession } from "@shigomori/contracts/modules/mirror";
import {
  isHaltedStatus,
  mirrorStopRefusalReason,
  mirrorFilesSettled,
  mirrorStopBlocker,
} from "@shigomori/contracts/modules/mirror";
import { ModalShell } from "@shigomori/ui/primitives/modal-shell.tsx";
import { useCommandAccess } from "@/hooks/remote/useCommandAccess";
import { useHostScope } from "@/hooks/remote/useHostScope";
import { useDeviceIcon } from "@/hooks/remote/useDevices";
import {
  useMirrorControls,
  useMirrorHistory,
  useSetMirrorIgnores,
} from "@/hooks/remote/useMirrors";
import { useWorktreeIgnoredPaths } from "@/hooks/remote/useWorktreeIgnoredPaths";
import {
  type IgnoreSelection,
  modeOf,
  resolveIgnores,
} from "@shigomori/contracts/leaveOutRule";
import { sameSelection, selectionOf } from "../flow/ignoreChoice";
import { browseWorktree, LeaveOutPicker } from "../flow/LeaveOutPicker";
import {
  MirrorHistoryListView,
  MirrorIgnoresApplyView,
  MirrorManageDialogView,
  type MirrorNames,
  MirrorPairStripView,
  type StopConfirm,
} from "@shigomori/ui/views/worktreeDetail/mirror/MirrorManageDialogView.tsx";
import type { MirrorLook } from "@shigomori/ui/views/worktreeDetail/mirror/mirrorStatus.ts";

export function MirrorManageDialog({
  session,
  view,
  names,
  revealUnder,
  onClose,
  onStopped,
}: {
  session: MirrorSession;
  view: MirrorLook;
  names: MirrorNames;
  revealUnder: string | undefined;
  onClose: () => void;
  onStopped: (removedCopy: boolean) => void;
}) {
  const { canCommand: canControl } = useCommandAccess();
  const worktree = {
    projectId: session.localProjectId,
    id: session.localWorktreeId,
    path: session.localRoot,
  };
  const controls = useMirrorControls();
  const setIgnores = useSetMirrorIgnores();
  const stop = useStopConfirm(controls, session, view, names, (removedCopy) => {
    onClose();
    onStopped(removedCopy);
  });
  const busy =
    session.stopping === true ||
    controls.pause.isPending ||
    controls.resume.isPending ||
    controls.stop.isPending ||
    setIgnores.isPending;
  const resumable = session.paused || isHaltedStatus(session.status);
  return (
    <ModalShell
      label={`Mirror with ${names.other}`}
      onClose={onClose}
      popoverClassName="max-w-3xl"
    >
      <MirrorManageDialogView
        session={session}
        view={view}
        names={names}
        revealUnder={revealUnder}
        canControl={canControl}
        busy={busy}
        resumable={resumable}
        stop={stop}
        onPauseResume={() =>
          (resumable ? controls.resume : controls.pause).mutate(session.session)
        }
        onClose={onClose}
        pair={<PairStrip session={session} names={names} />}
        ignores={
          <Ignores
            session={session}
            worktree={worktree}
            canControl={canControl}
            setIgnores={setIgnores}
          />
        }
        history={<HistoryList localWorktreeId={worktree.id} />}
      />
    </ModalShell>
  );
}

// Only force-stop if a warning was shown when confirming or after a host
// refusal. Key refusals by cycle and status so they clear once the session
// advances.
function useStopConfirm(
  controls: ReturnType<typeof useMirrorControls>,
  session: MirrorSession,
  view: MirrorLook,
  names: MirrorNames,
  onStopped: (removedCopy: boolean) => void,
): StopConfirm {
  const [confirming, setConfirming] = useState(false);
  const [warned, setWarned] = useState(false);
  const [refusal, setRefusal] = useState<{
    reason: string;
    at: string;
  } | null>(null);
  const moment = `${session.successfulCycles}:${session.git?.status ?? ""}`;
  const blocker =
    (view.paused === true ? "the mirror is paused" : undefined) ??
    mirrorStopBlocker(session) ??
    (refusal?.at === moment ? refusal.reason : undefined);
  const note =
    blocker === undefined
      ? `Removes the copy on ${names.copy}. It's in step, so nothing is lost.`
      : `Not confirmed in step: ${blocker}. Removing the copy on ${names.copy} now loses anything only it holds.`;
  return {
    confirming,
    blocker,
    note,
    pending: controls.stop.isPending || session.stopping === true,
    ask: () => {
      setWarned(blocker !== undefined);
      setConfirming(true);
    },
    cancel: () => setConfirming(false),
    confirm: () =>
      controls.stop.mutate(
        {
          session,
          force: warned && blocker !== undefined,
          copyName: names.copy,
        },
        {
          onSuccess: (result) => onStopped(result?.removedCopy !== false),
          onError: (error) => {
            const reason = mirrorStopRefusalReason(error);
            if (reason === undefined) return;
            setRefusal({ reason, at: moment });
            setWarned(true);
          },
        },
      ),
  };
}

function PairStrip({
  session,
  names,
}: {
  session: MirrorSession;
  names: MirrorNames;
}) {
  const { deviceId: runnerDeviceId } = useHostScope();
  return (
    <MirrorPairStripView
      session={session}
      names={names}
      runnerIcon={useDeviceIcon(runnerDeviceId)}
      copyIcon={useDeviceIcon(session.deviceId)}
    />
  );
}

function Ignores({
  session,
  worktree,
  canControl,
  setIgnores,
}: {
  session: MirrorSession;
  worktree: { projectId: string; id: string; path: string };
  canControl: boolean;
  setIgnores: ReturnType<typeof useSetMirrorIgnores>;
}) {
  const current = selectionOf(session);
  const [draft, setDraft] = useState<IgnoreSelection | null>(null);
  const selection = draft ?? current;
  const ignored = useWorktreeIgnoredPaths(worktree.projectId, worktree.id, {
    enabled: selection.base === "gitignored",
  });
  const settled = mirrorFilesSettled(session);
  // Also allow applying when the session's existing mode differs from the
  // normalized selection.
  const dirty =
    draft !== null &&
    (!sameSelection(draft, current) || modeOf(draft) !== session.ignoreMode);
  const waiting = selection.base === "gitignored" && ignored.data === undefined;
  const apply = () => {
    if (draft === null) return;
    setIgnores.mutate(
      { session: session.session, ...resolveIgnores(draft, ignored.data) },
      { onSuccess: () => setDraft(null) },
    );
  };
  return (
    <LeaveOutPicker
      value={selection}
      onChange={setDraft}
      ignored={ignored}
      renderBrowser={browseWorktree(worktree)}
      disabled={!canControl || setIgnores.isPending}
    >
      {dirty && (
        <MirrorIgnoresApplyView
          pending={setIgnores.isPending}
          disabled={setIgnores.isPending || waiting || !settled}
          settled={settled}
          onApply={apply}
          onRevert={() => setDraft(null)}
        />
      )}
    </LeaveOutPicker>
  );
}

function HistoryList({ localWorktreeId }: { localWorktreeId: string }) {
  const { data: events, isPending } = useMirrorHistory(localWorktreeId);
  return <MirrorHistoryListView events={events} isPending={isPending} />;
}
