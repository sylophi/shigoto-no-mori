import { useRef } from "react";
import { useScopedDeviceLabel } from "@/hooks/remote/useHostScope";
import {
  type TerminalFeed,
  type TerminalScreen,
  TerminalView,
} from "@shigomori/ui/views/terminal/TerminalView.tsx";
import { useClientConfigValue } from "@/hooks/config/useClientConfig";
import { useShigomoriConfig } from "@/hooks/config/useShigomoriConfig";
import { usePackageScripts } from "@/hooks/scripts/usePackageScripts";
import { useScriptRunner } from "@/hooks/scripts/useScriptRunner";
import { useScriptRuns } from "@/hooks/scripts/useScriptRuns";
import { peerOutputHiddenNote } from "@shigomori/ui/lib/commandAccessCopy.ts";
import { lifecycleCommand } from "@shigomori/contracts/lifecycleScripts";
import type { ScriptSlot } from "@/store/scriptSlot";
import type { Worktree } from "@shigomori/contracts/schemas";
import { ScriptConsoleView } from "@shigomori/ui/views/scriptConsole/ScriptConsoleView.tsx";
import { useOutside } from "@shigomori/ui/outside.tsx";

export function ScriptConsole({
  worktree,
  slot,
}: {
  worktree: Worktree;
  slot: ScriptSlot;
}) {
  const { key, state, busy, canRun, disabledReason, start, stop, clear } =
    useScriptRunner(worktree, slot);
  const scriptRuns = useScriptRuns();
  const deviceLabel = useScopedDeviceLabel();
  const { openUrl } = useOutside();
  const { data: config } = useShigomoriConfig(worktree.projectId);
  const terminalFontSize = useClientConfigValue((c) => c?.terminalFontSize);
  const { data: pkg } = usePackageScripts(worktree.projectId, worktree.id);
  const screen = useRef<TerminalScreen | null>(null);
  const { runId } = state;
  const live = state.status === "running" && state.interactive;
  const feed: TerminalFeed = (next) => {
    screen.current = next;
    const unfollow = scriptRuns.follow(key, runId, next);
    return () => {
      unfollow();
      screen.current = null;
    };
  };
  return (
    <ScriptConsoleView
      command={
        slot.kind === "package"
          ? (pkg?.scripts[slot.name] ?? "")
          : lifecycleCommand(slot, config, worktree.path)
      }
      state={state}
      busy={busy}
      readOnlyNote={canRun ? null : peerOutputHiddenNote(deviceLabel)}
      runDisabledReason={disabledReason}
      onRun={() => void start()}
      onStop={() => void stop()}
      onClear={!busy && state.hasOutput ? clear : null}
      terminal={
        <TerminalView
          // A rerun gets a fresh terminal: xterm applies writes later, so
          // the old run's tail could otherwise paint over the new one.
          key={`${key}:${runId ?? state.status}`}
          feed={feed}
          // A script runs in POSIX sh on every OS.
          syntax="posix"
          live={live}
          // A run with no PTY (a create's setup, an rm's teardown) writes to a
          // file.
          lineFeedsReturn={!state.interactive}
          fontSize={terminalFontSize}
          onInput={(data) => {
            if (live && runId !== null) scriptRuns.write(runId, data);
          }}
          onFit={(cols, rows) => {
            screen.current?.resize(cols, rows);
            if (live && runId !== null) scriptRuns.resize(runId, cols, rows);
          }}
          onLink={openUrl}
        />
      }
    />
  );
}
