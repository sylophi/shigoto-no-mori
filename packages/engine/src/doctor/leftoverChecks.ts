import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Path from "effect/Path";
import { plural, pluralize } from "@shigomori/contracts/words";
import { LOOPBACK_FILE, LoopbackFile } from "@shigomori/contracts/link";
import * as ProcessTable from "../ProcessTable.ts";
import { appFolders } from "../footprint.ts";
import * as Paths from "../Paths.ts";
import { byHostKind } from "../platform.ts";
import { pidAlive } from "../processes.ts";
import * as RunningScripts from "../RunningScripts.ts";
import { readTunnelPid, TUNNEL_PID_FILE } from "../tunnelPid.ts";
import { check } from "./documents.ts";
import { CHECK_TIMEOUT, type ReadsArea } from "./reads.ts";

export const makeLeftoverChecks = ({ reads }: { readonly reads: ReadsArea }) =>
  Effect.gen(function* () {
    const path = yield* Path.Path;
    const paths = yield* Paths.Paths;
    const processTable = yield* ProcessTable.ProcessTable;
    const { flavor, binaryName } = paths;
    const { readText } = reads;
    const STOPS_LEFTOVERS = byHostKind({
      app: "Open the app, which stops",
      headless: `Restart the host (\`${binaryName} service restart\`), which stops`,
    });
    // Until the app's next launch, a tunnel whose app crashed keeps this
    // machine reachable.
    const checkOrphanTunnel = Effect.gen(function* () {
      const { userData } = appFolders(flavor, paths);
      const raw = yield* readText(path.join(userData, TUNNEL_PID_FILE));
      if (Option.isNone(raw)) return [];
      const pid = readTunnelPid(raw.value);
      if (pid === undefined || pid < 2) return [];
      const found = yield* processTable
        .identify(pid)
        .pipe(Effect.timeoutOption(CHECK_TIMEOUT), Effect.map(Option.flatten));
      if (Option.isNone(found)) return [];
      const { parent, name } = found.value;
      // With the app alive it is the app's business. Outliving the host is a
      // parent that isn't the one the loopback names (launchd, init, a reaper).
      const host = yield* readText(
        path.join(paths.dataDir, LOOPBACK_FILE),
      ).pipe(
        Effect.map(Option.flatMap(Schema.decodeUnknownOption(LoopbackFile))),
      );
      if (
        !name.toLowerCase().includes("cloudflared") ||
        Option.exists(host, (file) => file.pid === parent)
      ) {
        return [];
      }
      return [
        check("Processes", "tunnel", "tunnel").warn(
          `a cloudflared tunnel (pid ${pid}) outlived the app that started it, so this machine stays reachable through it`,
          `${STOPS_LEFTOVERS} it at launch, or run \`kill ${pid}\`.`,
        ),
      ];
    });

    const checkOrphanScripts = Effect.gen(function* () {
      const recorded = yield* (yield* RunningScripts.RunningScripts).list;
      const owners = [...new Set(recorded.map(({ ownerPid }) => ownerPid))];
      const gone = new Set<number>();
      for (const owner of owners) {
        if (!(yield* pidAlive(owner))) gone.add(owner);
      }
      const orphans = yield* RunningScripts.survivors(
        recorded.filter(({ ownerPid }) => gone.has(ownerPid)),
      ).pipe(Effect.provideService(ProcessTable.ProcessTable, processTable));
      if (orphans.length === 0) return [];
      const n = orphans.length;
      return [
        check("Processes", "scripts", "scripts").warn(
          `${pluralize(n, "script")} the app started ${plural(n, "is", "are")} still running after it quit (${orphans.map(({ command }) => command).join(", ")}), holding ${plural(n, "its", "their")} ports`,
          `${STOPS_LEFTOVERS} them at launch, or run \`kill ${orphans.map(({ pid }) => String(pid)).join(" ")}\`.`,
        ),
      ];
    });

    return { checkOrphanTunnel, checkOrphanScripts };
  });

export type LeftoverChecksArea = Effect.Success<
  ReturnType<typeof makeLeftoverChecks>
>;
