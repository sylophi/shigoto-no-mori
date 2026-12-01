import { byPlatform } from "@shigomori/engine/platform";

export const showInFileManager = () =>
  byPlatform({
    darwin: "Show in Finder",
    linux: "Show in Folder",
    win32: "Show in File Explorer",
  });
