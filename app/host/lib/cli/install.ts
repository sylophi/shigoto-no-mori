// The app never installs on its own. At launch it only repairs an install the
// user already made whose target moved.
import { byFamily } from "@shigomori/engine/platform";
import { cliBinaryOf } from "./binary";
import { callFailureOf } from "@shigomori/contracts/errors";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import { uninstallShellIntegration } from "./shell";
import * as HostFacts from "@host/lib/HostFacts";
import { launchers } from "./launchers";
import { links } from "./links";
import type { Facts } from "./placement";

const placement = () => byFamily({ posix: links, windows: launchers });

export const cliStatus = Effect.flatMap(HostFacts.HostFacts, (facts) =>
  Effect.tryPromise({
    try: () => placement().status(facts),
    catch: callFailureOf,
  }),
);
export const installCli = (force: boolean) =>
  Effect.flatMap(HostFacts.HostFacts, (facts) =>
    Effect.tryPromise({
      try: () => placement().install(facts, force),
      catch: callFailureOf,
    }),
  );

// Hooks first, while the binary is still reachable. A hook failure must not
// strand the command, so its removal always runs and the failure surfaces
// after.
export const uninstallCliEverything = Effect.gen(function* () {
  const facts = yield* HostFacts.HostFacts;
  // The guarded hook line is inert without the command, so skipping isn't a
  // failure.
  const hooks =
    cliBinaryOf(facts) === null
      ? Exit.void
      : yield* Effect.exit(uninstallShellIntegration);
  yield* Effect.promise(() => placement().remove(facts));
  return yield* hooks;
});

export const repairCli = (facts: Facts) => placement().repair(facts);
