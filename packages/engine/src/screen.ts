// None on Linux with no display, where the text browser xdg-open falls back
// to would run in no terminal.
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { envVar } from "./environment.ts";
import { byPlatform } from "./platform.ts";

type Opener = {
  readonly program: string;
  readonly args: ReadonlyArray<string>;
};

export const screenOpener = Effect.gen(function* () {
  const display =
    (yield* envVar("DISPLAY")) + (yield* envVar("WAYLAND_DISPLAY"));
  return byPlatform({
    darwin: Option.some<Opener>({ program: "open", args: [] }),
    linux:
      display === ""
        ? Option.none<Opener>()
        : Option.some<Opener>({ program: "xdg-open", args: [] }),
    // rundll32 hands the rest of its command line, read by no shell, to the
    // handler, so a link's & % # and spaces arrive as they are. It exits 0
    // whatever the handler does, which shows its own dialog when it fails.
    win32: Option.some<Opener>({
      program: "rundll32.exe",
      args: ["url.dll,FileProtocolHandler"],
    }),
  });
});

export const NO_SCREEN = "this machine has no screen to open it on";
