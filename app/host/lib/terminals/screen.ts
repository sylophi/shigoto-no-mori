// A full-screen program draws its frame once and then only what changes,
// so the output's tail alone would leave those parts out.
import {
  type GridSize,
  TERMINAL_SCROLLBACK,
} from "@shigomori/contracts/schemas";
import { SerializeAddon } from "@xterm/addon-serialize";
import { UnicodeGraphemesAddon } from "@xterm/addon-unicode-graphemes";
import { Terminal } from "@xterm/headless";
import * as Effect from "effect/Effect";

export type Screen<A> = {
  // `unseen` is output no window took, whose queries the screen answers.
  readonly write: (data: string, at: A, unseen?: boolean) => void;
  readonly behind: () => number;
  readonly parsed: Effect.Effect<void>;
  readonly resize: (size: GridSize) => void;
  readonly snapshot: Effect.Effect<{
    readonly data: string;
    readonly size: GridSize;
    readonly at: A;
  }>;
  // Without the modes a program set: what the next start of the shell shows.
  readonly saved: Effect.Effect<string>;
};

const REGION_LAST = new RegExp(String.raw`\x1b\[(\d+);\d+r$`);

// A program launched into a new terminal asks before any window shows it,
// so the screen answers those queries. A window answers the rest.
export function makeScreen<A>(
  size: GridSize,
  past: string,
  at: A,
  answer: (data: string) => void,
): Screen<A> {
  const term = new Terminal({
    ...size,
    scrollback: TERMINAL_SCROLLBACK,
    allowProposedApi: true,
    cursorBlink: true,
    vtExtensions: { kittyKeyboard: true },
  });
  // A client's widths, so the lines come out as it lays them out.
  term.loadAddon(new UnicodeGraphemesAddon());
  const serializer = new SerializeAddon();
  term.loadAddon(serializer);
  let parsed = at;
  let behind = 0;
  let unseen = false;
  let queuedUnseen = false;
  term.onData((data) => {
    if (unseen) answer(data);
  });
  const write = (data: string, next: A, nextUnseen = false) => {
    if (nextUnseen !== queuedUnseen) {
      queuedUnseen = nextUnseen;
      term.write("", () => {
        unseen = nextUnseen;
      });
    }
    behind += data.length;
    term.write(data, () => {
      behind -= data.length;
      parsed = next;
    });
  };
  const afterParsed = <B>(read: () => B): Effect.Effect<B> =>
    Effect.callback((resume) => {
      term.write("", () => resume(Effect.succeed(read())));
    });
  write(past, at);
  return {
    write,
    behind: () => behind,
    parsed: afterParsed(() => undefined),
    resize: ({ cols, rows }) => term.resize(cols, rows),
    snapshot: afterParsed(() => {
      const data = serializer.serialize();
      // The scroll region puts the cursor home (the region's top in origin
      // mode).
      const region = REGION_LAST.exec(data)?.[1];
      const { cursorX, cursorY } = term.buffer.active;
      const top = term.modes.originMode ? Number(region) - 1 : 0;
      return {
        data:
          region === undefined
            ? data
            : `${data}\x1b[${cursorY + 1 - top};${cursorX + 1}H`,
        size: { cols: term.cols, rows: term.rows },
        at: parsed,
      };
    }),
    // Up to the cursor's line: the rows below it are blank, and a smaller
    // screen would scroll the lines above away for them.
    saved: afterParsed(() => {
      const { baseY, cursorY } = term.buffer.normal;
      return serializer.serialize({
        range: { start: 0, end: baseY + cursorY },
        excludeAltBuffer: true,
        excludeModes: true,
      });
    }),
  };
}
