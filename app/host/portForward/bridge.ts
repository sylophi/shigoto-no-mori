import type { Server, Socket } from "node:net";
import type { ChannelHandle } from "@shigomori/contracts/link";
import type { PeerChannels } from "@host/ipc/PeerReach";
import { mintHexId } from "@host/lib/hexId";
import { bridgeDuplexToChannel } from "@host/socket/channelStreams";

const FAILED_OPEN_LINGER_MS = 1_000;

// Loopback only so neither forwards nor the mirror gateway are reachable from
// other hosts.
export function listenLoopback(
  server: Server,
  port: number,
  host: "127.0.0.1" | "::1" = "127.0.0.1",
): Promise<number> {
  return new Promise<number>((resolve, reject) => {
    const onError = (error: Error) => {
      server.close();
      reject(error);
    };
    server.once("error", onError);
    server.listen(port, host, () => {
      server.off("error", onError);
      const address = server.address();
      if (address === null || typeof address === "string") {
        server.close();
        reject(new Error("listener bound without a TCP address"));
        return;
      }
      resolve(address.port);
    });
  });
}

export type BridgedConn = {
  destroy: () => void;
};

export function bridgeSocket(
  socket: Socket,
  opts: {
    channels: PeerChannels;
    open: (channelId: string) => Promise<void>;
    carried?: Buffer;
    // Runs after open resolves and before resuming local reads, so a preface
    // reply precedes stream bytes.
    onOpened?: () => void;
    onOpenFailed?: (error: unknown) => void;
    onClosed?: () => void;
  },
): BridgedConn {
  const channelId = mintHexId();
  let handle: ChannelHandle | null = null;
  let dead = false;
  let closedReported = false;
  const reportClosed = (): void => {
    if (closedReported) return;
    closedReported = true;
    opts.onClosed?.();
  };
  const destroy = (): void => {
    if (dead) return;
    dead = true;
    handle?.reset();
    socket.destroy();
    reportClosed();
  };
  // End instead of destroy so onOpenFailed replies (like gateway errors) flush
  // before FIN.
  const failOpen = (error: unknown): void => {
    if (dead) return;
    dead = true;
    handle?.reset();
    opts.onOpenFailed?.(error);
    socket.end();
    const killer = setTimeout(() => socket.destroy(), FAILED_OPEN_LINGER_MS);
    killer.unref?.();
    socket.once("close", () => clearTimeout(killer));
    reportClosed();
  };
  socket.setNoDelay(true);
  // Stay paused until open resolves so local bytes never arrive before the
  // remote end attaches.
  socket.pause();
  // Prevent uncaught error before the trailing close.
  socket.on("error", () => {});
  socket.on("close", () => {
    if (!dead) {
      dead = true;
      handle?.reset();
      reportClosed();
    }
  });

  void (async () => {
    // Attach locally before open so early remote bytes are not missed.
    try {
      const mux = await opts.channels();
      if (dead) return;
      handle = bridgeDuplexToChannel(
        socket,
        (endpoint) => mux.attach(channelId, endpoint),
        { onClosed: reportClosed },
      );
      await opts.open(channelId);
    } catch (error) {
      failOpen(error);
      return;
    }
    if (dead) return;
    opts.onOpened?.();
    if (opts.carried !== undefined && opts.carried.length > 0) {
      // Backpressured: leave socket paused until onWritable resumes it.
      if (!handle.write(opts.carried)) return;
    }
    socket.resume();
  })();

  return { destroy };
}
