import type { PortForwardSummary } from "@shigomori/contracts/modules/portForward";
import type {
  AgentSession,
  RunningScript,
  Terminal,
} from "@shigomori/contracts/schemas";
import type {
  HostScripts,
  HostTerminals,
  LiveMirror,
} from "@/hooks/live/useLiveActivity";
import type { WaitingAgent } from "@/lib/agentWatch";
import { listed, pluralize } from "@shigomori/contracts/words";
import { agentsNeedYou } from "@shigomori/ui/lib/agentNeeds.ts";

type LiveItem =
  | { kind: "agent"; session: AgentSession }
  | { kind: "script"; run: RunningScript }
  // Its place among its worktree's terminals, as the drawer's tabs count them.
  | { kind: "terminal"; terminal: Terminal; index: number }
  | { kind: "mirror"; mirror: LiveMirror }
  | { kind: "forward"; forward: PortForwardSummary };

export type LiveCard = {
  key: string;
  deviceId: string;
  worktree: { projectId: string; worktreeId: string } | null;
  items: LiveItem[];
};

export type LiveDevice = { deviceId: string; cards: LiveCard[] };

export function buildLive({
  agents,
  scripts,
  terminals,
  mirrors,
  forwards,
}: {
  agents: readonly WaitingAgent[];
  scripts: readonly HostScripts[];
  terminals: readonly HostTerminals[];
  mirrors: readonly LiveMirror[];
  forwards: readonly PortForwardSummary[];
}): LiveDevice[] {
  const devices = new Map<string, Map<string, LiveCard>>(
    scripts.map((host) => [host.deviceId, new Map()]),
  );
  const add = (
    deviceId: string,
    worktree: LiveCard["worktree"],
    item: LiveItem,
  ) => {
    let cards = devices.get(deviceId);
    if (cards === undefined) {
      cards = new Map();
      devices.set(deviceId, cards);
    }
    const key = worktree
      ? `${deviceId}:${worktree.projectId}:${worktree.worktreeId}`
      : `${deviceId}:ports`;
    let card = cards.get(key);
    if (card === undefined) {
      card = { key, deviceId, worktree, items: [] };
      cards.set(key, card);
    }
    card.items.push(item);
  };

  // Added in the order a card lists them.
  for (const { deviceId, projectId, worktreeId, session } of agents) {
    add(deviceId, { projectId, worktreeId }, { kind: "agent", session });
  }
  for (const { deviceId, runs } of scripts) {
    for (const run of runs) {
      add(
        deviceId,
        { projectId: run.projectId, worktreeId: run.worktreeId },
        { kind: "script", run },
      );
    }
  }
  for (const { deviceId, terminals: open } of terminals) {
    const counted = new Map<string, number>();
    for (const terminal of open) {
      const key = `${terminal.projectId}:${terminal.worktreeId}`;
      const index = counted.get(key) ?? 0;
      counted.set(key, index + 1);
      add(
        deviceId,
        { projectId: terminal.projectId, worktreeId: terminal.worktreeId },
        { kind: "terminal", terminal, index },
      );
    }
  }
  for (const mirror of mirrors) {
    const [deviceId, worktree] =
      mirror.kind === "session"
        ? [
            mirror.runnerDeviceId,
            {
              projectId: mirror.session.localProjectId,
              worktreeId: mirror.session.localWorktreeId,
            },
          ]
        : [
            mirror.copyDeviceId,
            {
              projectId: mirror.stream.projectId,
              worktreeId: mirror.stream.worktreeId,
            },
          ];
    add(deviceId, worktree, { kind: "mirror", mirror });
  }
  for (const forward of forwards) {
    add(forward.deviceId, forward.worktree ?? null, {
      kind: "forward",
      forward,
    });
  }

  const result: LiveDevice[] = [];
  for (const [deviceId, cards] of devices) {
    if (cards.size === 0) continue;
    result.push({
      deviceId,
      cards: [...cards.values()].toSorted(
        (a, b) => Number(a.worktree === null) - Number(b.worktree === null),
      ),
    });
  }
  return result;
}

export function summarize(devices: readonly LiveDevice[]): string {
  const items = devices.flatMap((device) =>
    device.cards.flatMap((card) => card.items),
  );
  const count = (kind: LiveItem["kind"]) =>
    items.filter((item) => item.kind === kind).length;
  const counted = (kind: LiveItem["kind"], noun: string) => {
    const n = count(kind);
    return n > 0 ? [pluralize(n, noun)] : [];
  };
  const running = listed([
    ...counted("script", "script"),
    ...counted("terminal", "terminal"),
    ...counted("forward", "port forward"),
    ...counted("mirror", "mirror"),
  ]);
  const agents = count("agent");
  const needYou = agents > 0 && agentsNeedYou(agents);
  if (needYou && running) return `${needYou}, with ${running} running`;
  if (needYou) return needYou;
  return running ? `${running} running` : "";
}
