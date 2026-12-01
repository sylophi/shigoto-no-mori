import type { ContractModule } from "@shigomori/contracts/contract";
import * as Context from "effect/Context";
import type { Link } from "@shared/ipc/transport";

export class ClientLinks extends Context.Service<
  ClientLinks,
  {
    readonly linkOf: (module: ContractModule) => Link;
  }
>()("sm/renderer/ClientLinks") {}
