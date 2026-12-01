// The engine spells every path with `/`. A device is told by its home's
// spelling, and by the path's only when its home is unknown: a typed `//x` is a
// share on Windows and `/x` elsewhere.
import {
  appendBrowsePathSegment,
  getBrowseDirectoryPath,
  getBrowseParentPath,
  isAnchoredPath,
  isWindowsPath,
  tildify,
  tildifyAndShorten,
} from "@shigomori/contracts/projectPaths";

export interface DevicePaths {
  readonly show: (path: string) => string;
  readonly read: (typed: string) => string;
  readonly parentOf: (path: string) => string | null;
  readonly childOf: (path: string, name: string) => string;
  readonly isFolder: (path: string) => boolean;
}

const POSIX: DevicePaths = {
  show: (path) => path,
  read: (typed) => typed.replace(/^\/+/, "/"),
  parentOf: getBrowseParentPath,
  childOf: appendBrowsePathSegment,
  isFolder: isAnchoredPath,
};

const WINDOWS: DevicePaths = {
  show: (path) => path.replaceAll("/", "\\"),
  read: (typed) => typed.replaceAll("\\", "/"),
  parentOf: (path) =>
    getBrowseParentPath(path) ?? (isWindowsPath(path) ? "/" : null),
  childOf: (path, name) =>
    getBrowseDirectoryPath(path) === "/"
      ? `${name}/`
      : appendBrowsePathSegment(path, name),
  // A path rooted without a drive is on whichever drive the host is.
  isFolder: (path) =>
    isWindowsPath(path) || (isAnchoredPath(path) && !path.startsWith("/")),
};

export function devicePaths(
  home: string | null | undefined,
  path = "",
): DevicePaths {
  return isWindowsPath(home || path) ? WINDOWS : POSIX;
}

export function shownFullPath(path: string, home: string | null | undefined) {
  return devicePaths(home, path).show(path);
}

export function shownPath(path: string, home: string | null | undefined) {
  return devicePaths(home, path).show(tildify(path, home));
}

export function shownShortPath(
  path: string,
  home: string | null | undefined,
  maxChars: number,
) {
  return devicePaths(home, path).show(tildifyAndShorten(path, home, maxChars));
}
