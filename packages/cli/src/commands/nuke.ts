// The bundled app runs the nuke itself (--sm-nuke), since only it can revoke
// the device and turn its login item off. This then removes what the app can't
// while it still runs.
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { existsSync, realpathSync, rmSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { TERMINAL_ID_ENV } from "@shigomori/contracts/modules/control";
import { programFile } from "@shigomori/engine/executables";
import {
  NUKE_EXIT,
  NUKE_SWITCH,
  removeLeftovers,
} from "@shigomori/engine/footprint";
import { type Flavor, flavorNames } from "@shigomori/engine/flavor";
import * as HostUnit from "@shigomori/engine/hostUnit";
import {
  HOST_BUNDLE,
  HOST_RUNTIME,
  installedVersionOf,
  linuxInstall,
} from "@shigomori/engine/linuxInstall";
import { childEnv } from "@shigomori/engine/processes";
import * as Paths from "@shigomori/engine/Paths";
import { byFamily, byPlatform } from "@shigomori/engine/platform";
import * as ProcessTable from "@shigomori/engine/ProcessTable";
import {
  windowsInstallRoot,
  windowsUpdateExe,
} from "@shigomori/engine/windowsInstall";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schedule from "effect/Schedule";
import * as Command from "effect/cli/Command";
import * as Flag from "effect/cli/Flag";
import { ExitCode, UsageError } from "../errors.ts";
import { rest } from "../here.ts";
import { note, out } from "../output.ts";

const QUIT_WITHIN_MS = 30_000;
const GONE_WITHIN_MS = 60_000;

const until = <R>(done: Effect.Effect<boolean, never, R>, ms: number) =>
  done.pipe(
    Effect.repeat({
      until: (held) => held,
      schedule: Schedule.spaced("250 millis"),
    }),
    Effect.timeoutOption(ms),
    Effect.flatMap(
      Option.match({ onNone: () => done, onSome: Effect.succeed }),
    ),
  );

type NukedApp = {
  readonly start: readonly [string, ...string[]];
  readonly quit: Effect.Effect<
    boolean,
    Effect.Error<Unit>,
    Effect.Services<Unit> | ProcessTable.ProcessTable
  >;
  // Its helpers exit a moment after it.
  readonly gone: Effect.Effect<void, never, ProcessTable.ProcessTable>;
  // A Linux install lives in the app's own folder, so it has none.
  readonly removal: {
    readonly place: string;
    readonly remove: Effect.Effect<void>;
  } | null;
};
type Unit = ReturnType<typeof HostUnit.uninstallUnit>;

const macApp = (appName: string): NukedApp | null => {
  const resources = dirname(realpathSync(process.execPath));
  const contents = dirname(resources);
  const bundle = dirname(contents);
  if (
    basename(resources) !== "Resources" ||
    basename(contents) !== "Contents" ||
    !bundle.endsWith(".app")
  ) {
    return null;
  }
  const executable = join(bundle, "Contents", "MacOS", appName);
  const runningFrom = (): number[] =>
    execFileSync("ps", ["-axo", "pid=,command="], { encoding: "utf8" })
      .split("\n")
      .map((row) => row.trim())
      .filter((row) => row.replace(/^\d+\s+/, "").startsWith(executable))
      .map((row) => Number.parseInt(row, 10));
  const closed = Effect.sync(() => runningFrom().length === 0);
  return {
    start: [executable],
    quit: Effect.suspend(() => {
      // Its window's own nuke would ask, so this quits it.
      const open = runningFrom();
      for (const pid of open) process.kill(pid, "SIGTERM");
      return open.length === 0
        ? Effect.succeed(true)
        : until(closed, QUIT_WITHIN_MS);
    }),
    gone: until(closed, GONE_WITHIN_MS).pipe(Effect.asVoid),
    removal: {
      place: bundle,
      remove: Effect.sync(() => {
        spawnSync(
          "/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister",
          ["-u", bundle],
          { stdio: "ignore" },
        );
        rmSync(bundle, { recursive: true, force: true });
      }),
    },
  };
};

const linuxApp = (
  flavor: Flavor,
  paths: Paths.Paths["Service"],
): NukedApp | null => {
  const install = linuxInstall(flavor, paths);
  const real = realpathSync(process.execPath);
  if (installedVersionOf(install, real) === undefined) return null;
  const folder = dirname(real);
  return {
    start: [join(folder, HOST_RUNTIME), join(folder, HOST_BUNDLE)],
    quit: HostUnit.uninstallUnit(install).pipe(Effect.as(true)),
    gone: Effect.void,
    removal: null,
  };
};

const windowsApp = (appName: string): NukedApp | null => {
  const resources = dirname(realpathSync(process.execPath));
  const updateExe = windowsUpdateExe(resources);
  if (!existsSync(updateExe)) return null;
  const program = programFile(appName);
  const closed = Effect.flatMap(ProcessTable.ProcessTable, (table) =>
    Effect.map(table.running(program), (running) => !running),
  );
  return {
    // The app's own exe, as the install's stub doesn't wait for what it starts.
    start: [join(dirname(resources), program)],
    quit: Effect.suspend(() => {
      spawnSync("taskkill", ["/IM", program], { stdio: "ignore" });
      return until(closed, QUIT_WITHIN_MS);
    }),
    gone: until(closed, GONE_WITHIN_MS).pipe(Effect.asVoid),
    removal: {
      place: windowsInstallRoot(resources),
      // Velopack's uninstall stops what runs from the install, this command
      // included, so it runs detached.
      remove: Effect.sync(() =>
        spawn(updateExe, ["uninstall", "--silent"], {
          detached: true,
          stdio: "ignore",
        }).unref(),
      ),
    },
  };
};

export const nuke = Command.make(
  "nuke",
  {
    rest,
    yes: Flag.Boolean("yes").pipe(Flag.withAlias("y"), Flag.withDefault(false)),
    keepApp: Flag.Boolean("keep-app").pipe(Flag.withDefault(false)),
  },
  (input) =>
    Effect.gen(function* () {
      const paths = yield* Paths.Paths;
      const names = flavorNames(paths.flavor);
      if (input.rest.length > 0) {
        return yield* new UsageError({ problem: "nuke takes no arguments." });
      }
      if (process.env[TERMINAL_ID_ENV] !== undefined) {
        return yield* new UsageError({
          problem: `nuke quits ${names.appName}, which would end this terminal and the nuke with it. Run it from a terminal outside ${names.appName}.`,
        });
      }
      if (!input.yes) {
        return yield* new UsageError({
          problem: `nuke deletes ${names.appName}'s data, worktrees, settings and sign-in from this machine, removes this device from your account, and deletes the app. Pass --yes to go ahead.`,
        });
      }
      const nuked = byPlatform({
        darwin: () => macApp(names.appName),
        linux: () => linuxApp(paths.flavor, paths),
        win32: () => windowsApp(names.appName),
      })();
      if (nuked === null) {
        return yield* new UsageError({
          problem: `nuke runs from ${byFamily({ posix: "a packaged", windows: "an installed" })} build's ${paths.binaryName}. A dev build's is in Settings, under Danger zone.`,
        });
      }
      if (input.keepApp && nuked.removal === null) {
        return yield* new UsageError({
          problem:
            "--keep-app keeps a Mac's bundle or a Windows install. A Linux install is in the app's own folder, so it goes.",
        });
      }
      if (!(yield* nuked.quit)) {
        return yield* new UsageError({
          problem: `${names.appName} didn't quit. Quit it and run nuke again.`,
        });
      }

      let left = false;
      let marked = false;
      for (let start = 0; ; start += 1) {
        if (start === 3) {
          return yield* new UsageError({
            problem: `${names.appName} didn't finish its nuke.`,
          });
        }
        const [command, ...args] = nuked.start;
        const code = spawnSync(command, [...args, `--${NUKE_SWITCH}`], {
          stdio: "inherit",
          env: childEnv(process.env),
        }).status;
        if (code === NUKE_EXIT.finished) break;
        if (code === NUKE_EXIT.finishedWithLeft) {
          left = true;
          break;
        }
        if (code === NUKE_EXIT.marked) {
          left = true;
          marked = true;
          break;
        }
        if (code === NUKE_EXIT.againWithLeft) left = true;
        else if (code !== NUKE_EXIT.again) {
          return yield* new UsageError({
            problem:
              code === NUKE_EXIT.running
                ? `${names.appName} is running. Quit it and run nuke again.`
                : `${names.appName} couldn't nuke (exit ${code}). Its log says why.`,
          });
        }
      }
      yield* nuked.gone;

      for (const { path, why } of removeLeftovers(
        paths.flavor,
        paths,
        marked && input.keepApp,
      )) {
        left = true;
        yield* out(`[nuke] left: ${path}: ${why}`);
      }
      const removal = input.keepApp ? null : nuked.removal;
      yield* out(
        `nuked ${names.appName}${removal === null ? "" : `, ${removal.place} with it`}`,
      );
      if (left) {
        yield* note(
          marked && input.keepApp
            ? `Some of it stayed, as said above. Once it's deleted, ${names.appName}'s next start finishes the nuke.`
            : "Some of it stayed, as said above.",
        );
      }
      // Last, as a Windows install's removal stops this command.
      if (removal !== null) yield* removal.remove;
      if (left) return yield* new ExitCode({ code: 1 });
    }),
);
