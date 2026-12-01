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

function countLive(devices: readonly LiveDevice[]): {
  agents: number;
  scripts: number;
  terminals: number;
  mirrors: number;
  forwards: number;
} {
  const counts = {
    agents: 0,
    scripts: 0,
    terminals: 0,
    mirrors: 0,
    forwards: 0,
  };
  for (const device of devices) {
    for (const card of device.cards) {
      for (const item of card.items) {
        if (item.kind === "agent") counts.agents++;
        else if (item.kind === "script") counts.scripts++;
        else if (item.kind === "terminal") counts.terminals++;
        else if (item.kind === "mirror") counts.mirrors++;
        else counts.forwards++;
      }
    }
  }
  return counts;
}

export function summarize(devices: readonly LiveDevice[]): string {
  const { agents, scripts, terminals, forwards, mirrors } = countLive(devices);
  const parts = [
    scripts > 0 && pluralize(scripts, "script"),
    terminals > 0 && pluralize(terminals, "terminal"),
    forwards > 0 && pluralize(forwards, "port forward"),
    mirrors > 0 && pluralize(mirrors, "mirror"),
  ].filter((part) => part !== false);
  const running = listed(parts);
  const needYou = agents > 0 && agentsNeedYou(agents);
  if (needYou && running) return `${needYou}, with ${running} running`;
  if (needYou) return needYou;
  return running ? `${running} running` : "";
}
