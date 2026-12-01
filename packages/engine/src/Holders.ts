// Windows deletes or moves no folder a process works in, so the app's
// terminals let go right before the files go. It comes after the delete's
// checks and cleanup, so a delete they refuse keeps them.
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { byFamily } from "./platform.ts";

// A worktree, or without `worktreeId` every one of the project.
type Owner = { readonly projectId: string; readonly worktreeId?: string };

export class Holders extends Context.Service<
  Holders,
  { readonly release: (owner: Owner) => Effect.Effect<void> }
>()("sm/engine/Holders") {}

export const releaseHolders = (owner: Owner) =>
  byFamily({
    posix: Effect.void,
    windows: Effect.flatMap(Effect.serviceOption(Holders), (holders) =>
      Option.isNone(holders) ? Effect.void : holders.value.release(owner),
    ),
  });
