import type * as Socket from "effect/socket/Socket";

type Listener = (event: Socket.WebSocketEvent) => void;

export type PortEnds = {
  readonly postMessage: (data: Uint8Array) => void;
  readonly close: () => void;
  readonly listen: (
    onMessage: (data: unknown) => void,
    onClose: () => void,
  ) => void;
};

export function portSocket(port: PortEnds): Socket.WebSocketLike {
  const listeners = {
    open: new Set<Listener>(),
    message: new Set<Listener>(),
    error: new Set<Listener>(),
    close: new Set<Listener>(),
  };
  // Track wrapped once-listeners so removeEventListener matches the original
  // callback.
  const onceOf = new Map<Listener, Listener>();
  let readyState = 1;
  const emit = (type: keyof typeof listeners, event: Socket.WebSocketEvent) => {
    for (const listener of listeners[type]) listener(event);
  };
  const closed = () => {
    if (readyState === 3) return;
    readyState = 3;
    emit("close", { code: 1000 });
  };
  port.listen((data) => emit("message", { data }), closed);
  return {
    get readyState() {
      return readyState;
    },
    addEventListener(type, listener, options) {
      if (options?.once !== true) {
        listeners[type].add(listener);
        return;
      }
      const once: Listener = (event) => {
        listeners[type].delete(once);
        onceOf.delete(listener);
        listener(event);
      };
      onceOf.set(listener, once);
      listeners[type].add(once);
    },
    removeEventListener(type, listener) {
      listeners[type].delete(onceOf.get(listener) ?? listener);
      onceOf.delete(listener);
    },
    send(data) {
      if (readyState !== 1) throw new Error("the port is closed");
      port.postMessage(
        typeof data === "string" ? new TextEncoder().encode(data) : data,
      );
    },
    close() {
      if (readyState === 3) return;
      port.close();
      closed();
    },
  };
}
