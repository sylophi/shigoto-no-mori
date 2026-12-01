import * as Effect from "effect/Effect";
import { type Account, HostAccount, UNREPORTED } from "@host/lib/HostAccount";
import * as Graph from "./graph";

const account = (): Account =>
  Graph.readNow(
    Effect.flatMap(HostAccount, (it) => it.current),
    () => UNREPORTED,
  );

export function acceptsPeerCommands(): boolean {
  return account().facts?.acceptsCommands === true;
}
