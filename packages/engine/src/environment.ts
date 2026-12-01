import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import { byFamily } from "./platform.ts";

export const envVar = (name: string) =>
  Config.String(name).pipe(Effect.orElseSucceed(() => ""));

// Windows keeps a variable's name in the case it was set in (`Path`), so a
// PATH set over a copy of the environment is a second one, and node-pty
// hands a child both. Only PATH is renamed, as Git Bash reads names by case.
export const uppercasePath = () =>
  byFamily({
    posix: () => {},
    windows: () => {
      const path = process.env["PATH"];
      if (path === undefined) return;
      delete process.env["PATH"];
      process.env["PATH"] = path;
    },
  })();
