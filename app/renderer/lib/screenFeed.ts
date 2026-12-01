// A dropped link is attached again after the screen's last chunk, so
// nothing repeats or goes missing, or, once the host's history no longer
// reaches back that far, starts over from all of it. A restarted host runs
// another incarnation of a terminal's shell, so the screen starts over then
// too.
import { backoffDelayMs } from "@shared/remote/ladder";
import type { TerminalScreen } from "@shigomori/ui/views/terminal/TerminalView.tsx";
import type * as Stream from "effect/Stream";
import type { HostApi } from "@/hooks/remote/useHostScope";

const noop = (): void => {};

const RETRY_DELAYS_MS: readonly [number, ...number[]] = [
  250, 500, 1_000, 2_000, 5_000,
];

// A script run has one incarnation, so its marks name none.
type Mark = {
  readonly incarnation?: string | undefined;
  readonly seq: number;
};

type FeedEvent =
  | ({
      readonly kind: "history";
      readonly data: string;
      readonly reset: boolean;
    } & Mark)
  | { readonly kind: "output"; readonly data: string; readonly seq: number }
  | { readonly kind: "size"; readonly cols: number; readonly rows: number }
  | { readonly kind: "exit" };

// `feed` opens a terminal's or a script run's stream after a mark.
export function followScreen(
  api: Pick<HostApi, "listen">,
  feed: (after: Mark | undefined) => Stream.Stream<FeedEvent, unknown>,
  screen: TerminalScreen,
  // Its program ended, or the host no longer knows it.
  onEnd: () => void,
  gone: (failure: unknown) => boolean = () => false,
): () => void {
  let after: Mark | undefined;
  let stopped = false;
  let attempt = 0;
  let stop = noop;
  let timer: ReturnType<typeof setTimeout> | undefined;
  // So an attach a later one replaced writes nothing more.
  let current = 0;
  const watch = () => {
    current += 1;
    const mine = current;
    stop = api.listen(
      feed(after),
      (event) => {
        if (mine !== current || stopped) return;
        attempt = 0;
        switch (event.kind) {
          case "history":
            screen.replay(event.data, event.reset);
            after = { incarnation: event.incarnation, seq: event.seq };
            return;
          case "output":
            if (after !== undefined && event.seq <= after.seq) return;
            // The host dropped chunks this reader was too slow for.
            if (after === undefined || event.seq !== after.seq + 1) {
              stop();
              watch();
              return;
            }
            screen.write(event.data);
            after = { ...after, seq: event.seq };
            return;
          case "size":
            screen.resize(event.cols, event.rows);
            return;
          case "exit":
            stopped = true;
            onEnd();
            return;
        }
      },
      (failure) => {
        if (mine !== current || stopped) return;
        if (failure === undefined || gone(failure)) {
          stopped = true;
          onEnd();
          return;
        }
        const wait = backoffDelayMs(RETRY_DELAYS_MS, attempt);
        attempt += 1;
        timer = setTimeout(watch, wait);
      },
    );
  };
  watch();
  return () => {
    stopped = true;
    clearTimeout(timer);
    stop();
  };
}
