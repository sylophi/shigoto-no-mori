import { rmSync } from "node:fs";
import { join } from "node:path";
import { app, dialog, shell } from "electron";
import { errorMessageOf } from "@shigomori/contracts/errors";
import { NUKE_MARKER, nukedPaths, writeNukeMarker } from "@shared/nuke";
import { names } from "../flavor";
import { showInFileManager } from "./fileManager";
import { setsLoginItem } from "./liveness";

export function nukeShell(): void {
  if (setsLoginItem()) {
    app.setLoginItemSettings({ openAtLogin: false });
  }
  writeNukeMarker(app.getPath("userData"), nukedPaths(app.getPath("logs")));
}

export async function openPastStuckNuke(
  left: readonly { readonly path: string; readonly why: string }[],
): Promise<boolean> {
  const { response } = await dialog.showMessageBox({
    type: "warning",
    message: `${names.appName} couldn't finish erasing itself`,
    detail: `${left.map((stayed) => `${stayed.path}: ${stayed.why}`).join("\n")}\n\nDelete what's named here, then open the app again to finish.`,
    buttons: [showInFileManager(), "Open Without Finishing", "Quit"],
    defaultId: 0,
    cancelId: 2,
  });
  if (response === 1) {
    const marker = join(app.getPath("userData"), NUKE_MARKER);
    try {
      rmSync(marker, { force: true });
      return true;
    } catch (error) {
      dialog.showErrorBox(
        `${names.appName} couldn't open`,
        `${marker}: ${errorMessageOf(error)}`,
      );
      return false;
    }
  }
  const first = left[0];
  if (response === 0 && first !== undefined) shell.showItemInFolder(first.path);
  return false;
}
