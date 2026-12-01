// Host code a proof reaches answers instead of waiting for a graph that
// never comes (EFFECT.md, runtime boundaries).
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, realpath } from "@shigomori/engine/canonicalPath";
import * as NodeServices from "@shared/nodeServices";
import { childDefaults } from "@shigomori/engine/processes";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Migration from "@shigomori/engine/Migration";
import * as ManagedRuntime from "effect/ManagedRuntime";
import * as FileSync from "../../host/fileSync/FileSync.ts";
import * as ScratchIndex from "../../host/mirror/ScratchIndex.ts";
import * as Engine from "../../host/lib/Engine.ts";
import * as BackgroundFetch from "../../host/lib/BackgroundFetch.ts";
import * as CliShell from "../../host/lib/cli/shell.ts";
import * as GithubCli from "../../host/lib/githubCli/GithubCli.ts";
import * as PullRequestMaps from "../../host/lib/githubCli/PullRequestMaps.ts";
import * as Scripts from "../../host/lib/Scripts.ts";
import * as ScriptRuns from "../../host/lib/scripts/ScriptRuns.ts";
import * as ProcessTrees from "../../host/lib/scripts/ProcessTrees.ts";
import * as ScriptChanges from "../../host/lib/scripts/ScriptChanges.ts";
import * as Terminals from "../../host/lib/terminals/Terminals.ts";
import * as HostAccount from "../../host/lib/HostAccount.ts";
import * as Sharing from "../../host/lib/Sharing.ts";
import * as Moves from "../../host/lib/sync/Moves.ts";
import * as MoveQueue from "../../host/lib/sync/MoveQueue.ts";
import * as OrphanSweep from "../../host/lib/scripts/OrphanSweep.ts";
import * as Views from "../../host/lib/Views.ts";
import * as HostPushes from "../../host/lib/HostPushes.ts";
import { mirrorsOnDelete } from "../../host/mirror/onDelete.ts";
import * as MirrorLedger from "../../host/mirror/MirrorLedger.ts";
import * as EngineStoreChanges from "@shigomori/engine/StoreChanges";
import { MirrorsOnDelete } from "@shigomori/engine/MirrorsOnDelete";
import * as Ports from "../../host/lib/Ports.ts";
import { sandboxEngine } from "./sandboxEngine.mts";
import * as Villagers from "../../host/lib/VillagerData.ts";
import * as Worktrees from "../../host/lib/Worktrees.ts";
import { terminalStart, terminalWorktrees } from "../../host/ipc/scriptRun.ts";
import * as HostStandIns from "./hostStandIns.mts";
import { nativefs } from "../../../packages/engine/test/lib/nativefs.ts";

export const engineDataDir = join(
  realpath(mkdtempSync(join(tmpdir(), "sm-proof-data-"))),
  "data",
);

// Read when the graph is built. Set here, so a proof never writes to the dev
// app's data dir.
process.env.SHIGOMORI_DATA_DIR = engineDataDir;
// Never the developer's own gh config.
process.env.GH_CONFIG_DIR = join(engineDataDir, "..", "gh-config");
// Keeps the shells' history out of the developer's. zsh names it from
// ZDOTDIR (macOS's /etc/zshrc), so this ZDOTDIR's startup files read the
// developer's own and then name the run's history. Bash's is HISTFILE.
const zdotdir = join(engineDataDir, "..", "zdotdir");
mkdirSync(zdotdir, { recursive: true });
const ownFile = (file: string) =>
  `ZDOTDIR=$SM_USER_ZDOTDIR\n[ -f "$ZDOTDIR/${file}" ] && . "$ZDOTDIR/${file}"\nZDOTDIR=$SM_RUN_ZDOTDIR\n`;
writeFileSync(
  join(zdotdir, ".zshenv"),
  'SM_RUN_ZDOTDIR=$ZDOTDIR\nZDOTDIR=${SM_USER_ZDOTDIR:-$HOME}\n[ -f "$ZDOTDIR/.zshenv" ] && . "$ZDOTDIR/.zshenv"\nSM_USER_ZDOTDIR=$ZDOTDIR\nZDOTDIR=$SM_RUN_ZDOTDIR\n',
);
for (const file of [".zprofile", ".zlogin", ".zlogout"]) {
  writeFileSync(join(zdotdir, file), ownFile(file));
}
writeFileSync(
  join(zdotdir, ".zshrc"),
  `${ownFile(".zshrc")}HISTFILE=$SM_RUN_ZDOTDIR/.zsh_history\n`,
);
process.env.SM_USER_ZDOTDIR = process.env.ZDOTDIR ?? "";
process.env.ZDOTDIR = zdotdir;
process.env.HISTFILE = join(zdotdir, ".bash_history");
const engine = Engine.layer({
  flavor: "dev",
  nativefs: nativefs(),
  sm: "smd",
}).pipe(Layer.provideMerge(Migration.layer));

const hostBelow = Worktrees.layer.pipe(
  Layer.provideMerge(
    Scripts.layer({ hurried: () => false, env: () => process.env }),
  ),
  Layer.provideMerge(
    Terminals.layer({
      start: terminalStart,
      worktrees: terminalWorktrees,
    }),
  ),
  Layer.provideMerge(
    Layer.mergeAll(
      Ports.layer,
      PullRequestMaps.layer,
      Villagers.deviceLayer,
      Views.layer,
      Sharing.layer,
      HostAccount.layer,
      Moves.layer,
      // No fetches behind a proof's back.
      Layer.succeed(
        BackgroundFetch.BackgroundFetch,
        BackgroundFetch.BackgroundFetch.of({
          refreshProject: () => Effect.void,
          sweepForPeer: () => Effect.succeed({ leaseMs: 0 }),
          setWindowFocused: () => {},
        }),
      ),
      OrphanSweep.layer,
      ScratchIndex.layer,
    ),
  ),
  Layer.provideMerge(Layer.effect(MirrorsOnDelete, mirrorsOnDelete("both"))),
  Layer.provideMerge(MirrorLedger.layer),
  Layer.provideMerge(HostStandIns.layer),
  Layer.provideMerge(HostPushes.layer),
  Layer.provideMerge(EngineStoreChanges.layer),
  Layer.provideMerge(ScriptRuns.layer),
  Layer.provideMerge(ProcessTrees.layer(nativefs())),
  Layer.provideMerge(ScriptChanges.layer),
  Layer.provideMerge(FileSync.layer(() => null)),
  Layer.provideMerge(GithubCli.layer),
  Layer.provideMerge(CliShell.layer),
  Layer.provideMerge(engine),
  Layer.provideMerge(childDefaults),
  Layer.provideMerge(NodeServices.layer),
);

const runtime = ManagedRuntime.make(
  MoveQueue.layer.pipe(Layer.provideMerge(hostBelow)),
);

export type Services = ManagedRuntime.ManagedRuntime.Services<typeof runtime>;

export const hostContext = async () => {
  const context = await runtime.context();
  const sandbox = sandboxEngine();
  return sandbox === undefined ? context : Context.merge(context, sandbox);
};
export const runHost = async <A, E>(effect: Effect.Effect<A, E, Services>) =>
  Effect.runPromiseWith(await hostContext())(effect);

export const startHost = () => runtime.context();
export const disposeHost = async () => {
  await runtime.dispose();
  rmSync(join(engineDataDir, ".."), { recursive: true, force: true });
};
