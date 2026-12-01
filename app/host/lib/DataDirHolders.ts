// What holds the data folder beyond the scripts, let go before a move takes the
// folder away.
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";

export class DataDirHolders extends Context.Service<
  DataDirHolders,
  { readonly release: Effect.Effect<void> }
>()("sm/host/DataDirHolders") {}
