// Each folder has one canonical spelling. On macOS and Linux it is the OS's
// own with a single leading "/", so a stored path starting with `//` is always
// a Windows share. On Windows it is Git for Windows': `/` separated, upper-case
// drive, no `\\?\` prefix, case as the disk has it.
// A path is made canonical where it comes in, never where it is used. Raw
// `node:path` and `process.*` results are not canonical on Windows.
import { realpathSync } from "node:fs";
import * as NodePath from "node:path";
import {
  expandHome,
  isAnchoredPath,
  isWindowsPath,
} from "@shigomori/contracts/projectPaths";
import { byFamily } from "./platform.ts";

export const canonicalPath = (raw: string): string =>
  byFamily({ posix: posixPath, windows: windowsPath })(raw);

export const join = (...paths: ReadonlyArray<string>) =>
  canonicalPath(NodePath.join(...paths));

export const dirname = (path: string) => canonicalPath(NodePath.dirname(path));

export const resolve = (...paths: ReadonlyArray<string>) =>
  canonicalPath(NodePath.resolve(...paths));

// On Windows the OS's own, as git resolves it.
export const realpath = (path: string) =>
  canonicalPath(
    byFamily({
      posix: realpathSync,
      windows: realpathSync.native,
    })(path),
  );

const posixPath = (raw: string) => raw.replace(/^\/+/, "/");

// On Windows one rooted without a drive (`/Users/me`) is on the current drive,
// and is spelled with it.
export const expandHomeAt = (home: string, typed: string) => {
  const path = expandHome(home, canonicalPath(typed));
  return byFamily({
    posix: () => path,
    windows: () => (/^\/(?!\/)/.test(path) ? resolve(path) : path),
  })();
};

// macOS and Linux read a drive (`C:/x`) as a relative path.
export const isAnchoredHere = (typed: string) =>
  isAnchoredPath(typed) &&
  byFamily({ posix: !isWindowsPath(canonicalPath(typed)), windows: true });

const windowsPath = (raw: string): string => {
  const path = raw
    .replaceAll("\\", "/")
    .replace(/^\/\/[?.]\/UNC\//i, "//")
    .replace(/^\/\/[?.]\/(?=[A-Za-z]:)/, "")
    .replace(/(?<!^)\/+/g, "/")
    .replace(/^[a-z]:/, (drive) => drive.toUpperCase());
  const trimmed = path.replace(/\/+$/, "");
  return trimmed !== path && /^([A-Z]:)?$/.test(trimmed)
    ? `${trimmed}/`
    : trimmed;
};
