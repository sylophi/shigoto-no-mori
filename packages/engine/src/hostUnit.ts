import { userInfo } from "node:os";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import type { Flavor } from "./flavor.ts";
import { type LinuxInstall, unitText } from "./linuxInstall.ts";
import { exec } from "./processes.ts";

class UnitFailed extends Schema.TaggedError<UnitFailed>()("UnitFailed", {
  command: Schema.String,
  output: Schema.String,
}) {
  override get message(): string {
    const said = this.output.trim();
    return said === ""
      ? `\`${this.command}\` failed.`
      : `\`${this.command}\` failed: ${said}`;
  }
}

const run = (command: string, args: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const { stdout, code } = yield* exec(command, args, {
      timeout: "1 minute",
      all: true,
      anyExit: true,
    });
    if (code !== 0) {
      return yield* new UnitFailed({
        command: [command, ...args].join(" "),
        output: stdout,
      });
    }
    return stdout;
  });

const systemctl = (...args: ReadonlyArray<string>) =>
  run("systemctl", ["--user", ...args]);

type UnitState = {
  readonly installed: boolean;
  readonly enabled: boolean;
  readonly running: boolean;
  readonly pid: number;
};

export const unitState = (install: LinuxInstall) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const shown = yield* systemctl(
      "show",
      install.unitName,
      "-p",
      "UnitFileState,ActiveState,MainPID",
    );
    const field = (name: string) =>
      new RegExp(`^${name}=(.*)$`, "m").exec(shown)?.[1] ?? "";
    return {
      installed: yield* fs.exists(install.unit),
      enabled: field("UnitFileState") === "enabled",
      running: field("ActiveState") === "active",
      pid: Number(field("MainPID")) || 0,
    } satisfies UnitState;
  });

// A user logind doesn't know yet (no session, as under `su`) isn't lingering.
export const lingering = Effect.suspend(() =>
  run("loginctl", [
    "show-user",
    String(userInfo().uid),
    "-p",
    "Linger",
    "--value",
  ]),
).pipe(
  Effect.map((said) => said.trim() === "yes"),
  Effect.orElseSucceed(() => false),
);

// (Re)started, so a host already running moves to the version `current` now
// names. A user may turn lingering on for themselves where polkit lets them.
export const installUnit = (flavor: Flavor, install: LinuxInstall) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    yield* fs.makeDirectory(path.dirname(install.unit), { recursive: true });
    yield* fs.writeFileString(install.unit, unitText(flavor, install));
    yield* systemctl("daemon-reload");
    yield* systemctl("enable", install.unitName);
    yield* systemctl("restart", install.unitName);
    if (yield* lingering) return true;
    yield* run("loginctl", ["enable-linger"]).pipe(Effect.ignore);
    return yield* lingering;
  });

// No unit is no failure.
export const uninstallUnit = (install: LinuxInstall) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    if (!(yield* fs.exists(install.unit))) return;
    yield* systemctl("disable", "--now", install.unitName);
    yield* fs.remove(install.unit);
    yield* systemctl("daemon-reload");
  });

export const startUnit = (install: LinuxInstall) =>
  systemctl("start", install.unitName).pipe(Effect.asVoid);

export const stopUnit = (install: LinuxInstall) =>
  systemctl("stop", install.unitName).pipe(Effect.asVoid);

export const restartUnit = (install: LinuxInstall) =>
  systemctl("restart", install.unitName).pipe(Effect.asVoid);
