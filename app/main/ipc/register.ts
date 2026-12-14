import { ipcMain, MessageChannelMain, type WebContents } from "electron";
import * as Effect from "effect/Effect";
import * as FiberSet from "effect/FiberSet";
import * as Layer from "effect/Layer";
import * as PubSub from "effect/PubSub";
import { layerLatch } from "@shared/layerLatch";
import { type ContractModule, nameOf } from "@shigomori/contracts/contract";
import { isHostSide } from "@shigomori/contracts/link";
import type {
  PushKeys,
  PushProducerPayload,
  Handlers,
  ViewHandlers,
} from "@shigomori/contracts/types";
import { resolvePush } from "@shared/ipc/push";
import { SHELL_PORT_CHANNEL } from "@shared/ipc/channels";
import type { HandlerContext } from "@shared/ipc/transport";
import * as ShellLink from "./ShellLink";
import { createShellRegistrar } from "./shellRegistrar";

const shellRegistrar = createShellRegistrar();

const link = layerLatch<{
  readonly service: ShellLink.ShellLink["Service"];
  readonly run: (effect: Effect.Effect<void>) => void;
}>("The shell link");
export const shellLinkLayer = Layer.effectDiscard(
  link.provide(
    Effect.gen(function* () {
      const service = yield* ShellLink.ShellLink;
      const runFork = yield* FiberSet.makeRuntime<never>();
      return {
        service,
        run: (effect: Effect.Effect<void>) => void runFork(effect),
      };
    }),
  ),
).pipe(Layer.provide(ShellLink.layer(shellRegistrar)));

export function installShellPorts(): void {
  ipcMain.on(SHELL_PORT_CHANNEL, (event) => {
    const { port1, port2 } = new MessageChannelMain();
    void Effect.runPromise(link.get).then(
      ({ service, run }) => run(service.attach(port1, event.sender)),
      () => {},
    );
    event.sender.postMessage(SHELL_PORT_CHANNEL, null, [port2]);
  });
}

function shellSide<M extends ContractModule>(module: M): M {
  if (isHostSide(module)) {
    throw new Error(`${nameOf(module)} is the host's, not the shell's`);
  }
  return module;
}

export function registerContract<M extends ContractModule>(
  module: M,
  handlers: Handlers<M, HandlerContext>,
): void {
  shellRegistrar.serve(shellSide(module), handlers);
}

export function registerViews<M extends ContractModule>(
  module: M,
  views: ViewHandlers<M, never>,
): void {
  shellRegistrar.view(shellSide(module), views);
}

export function broadcast<M extends ContractModule, K extends PushKeys<M>>(
  module: M,
  key: K,
  payload: PushProducerPayload<M, K>,
  webContents: WebContents,
): void {
  const { channel, payload: parsed } = resolvePush(module, key, payload);
  const up = link.now();
  up?.run(up.service.pushTo(webContents, { channel, payload: parsed }));
}

export function broadcastAll<M extends ContractModule, K extends PushKeys<M>>(
  module: M,
  key: K,
  payload: PushProducerPayload<M, K>,
): void {
  const { channel, payload: parsed } = resolvePush(module, key, payload);
  PubSub.publishUnsafe(shellRegistrar.pushes, { channel, payload: parsed });
}
