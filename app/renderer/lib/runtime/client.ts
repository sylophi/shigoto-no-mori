// Disposed when the page goes, which ends every call, view and push still
// running on it.
import * as Layer from "effect/Layer";
import * as ManagedRuntime from "effect/ManagedRuntime";
import * as Api from "./Api";
import type { ClientLinks } from "./ClientLinks";

export type Client = {
  readonly api: Api.ClientApi;
  readonly dispose: () => Promise<void>;
};

const runtimeOf = (links: Layer.Layer<ClientLinks>) =>
  ManagedRuntime.make(Api.layer.pipe(Layer.provide(links)));

export async function startClient(
  links: Layer.Layer<ClientLinks>,
): Promise<Client> {
  const runtime = runtimeOf(links);
  return {
    api: await runtime.runPromise(Api.Api),
    dispose: () => runtime.dispose(),
  };
}

export function startClientNow(links: Layer.Layer<ClientLinks>): Client {
  const runtime = runtimeOf(links);
  return {
    api: runtime.runSync(Api.Api),
    dispose: () => runtime.dispose(),
  };
}

// One the browser keeps to come back to (the back-forward cache) is left
// as it is.
export function disposeWithPage(client: Pick<Client, "dispose">): void {
  window.addEventListener("pagehide", (event) => {
    if (!event.persisted) void client.dispose();
  });
}
