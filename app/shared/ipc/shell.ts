import { allContractModules } from "@shigomori/contracts/allModules";
import { callsOf } from "@shigomori/contracts/contract";
import { isHostSide } from "@shigomori/contracts/link";
import * as RpcGroup from "effect/rpc/RpcGroup";
import { portLink } from "@shared/remote/portLink";

export const SHELL_PORT_CHANNEL = "shell:port";

export const ShellGroup = RpcGroup.make(
  ...allContractModules
    .filter((module) => !isHostSide(module))
    .flatMap((module) => callsOf(module)),
);

export function shellLink(port: MessagePort) {
  return portLink(
    {
      // Slice so MessagePort clones only this frame instead of the encoder's
      // shared backing buffer.
      postMessage: (data) => port.postMessage(data.slice()),
      close: () => port.close(),
      listen: (onMessage, onClose) => {
        port.addEventListener("message", (event) => onMessage(event.data));
        port.addEventListener("close", onClose);
        port.start();
      },
    },
    ShellGroup,
  );
}
