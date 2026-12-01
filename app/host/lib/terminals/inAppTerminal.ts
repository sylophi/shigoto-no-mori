import * as Open from "@shigomori/engine/Open";
import * as Effect from "effect/Effect";
import { Terminals } from "./Terminals";

export const inAppTerminal = <E, R>(open: Effect.Effect<unknown, E, R>) =>
  Effect.gen(function* () {
    const terminals = yield* Terminals;
    let terminalId: string | undefined;
    yield* open.pipe(
      Effect.provideService(Open.AppTerminal, {
        run: ({ project, worktree }, command) =>
          Effect.map(
            terminals.open({
              projectId: project.id,
              worktreeId: worktree.id,
              command,
            }),
            (terminal) => {
              terminalId = terminal.terminalId;
            },
          ),
      }),
    );
    return { terminalId };
  });
