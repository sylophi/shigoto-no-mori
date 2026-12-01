import { rmSync } from "node:fs";
import { join } from "node:path";
import { app, dialog, shell } from "electron";
import type { NukeReport } from "@shigomori/contracts/schemas";
import { errorMessageOf } from "@shigomori/contracts/errors";
import { NUKE_MARKER, nukedPaths, writeNukeMarker } from "@shared/nuke";
import { names } from "../flavor";
import { showInFileManager } from "./fileManager";
import { signOutForNuke } from "./account";
import { setsLoginItem } from "./liveness";
import { hostKind } from "@shigomori/engine/platform";

export async function nukeShell(): Promise<NukeReport> {
  const left: NukeReport["left"][number][] = [];
  try {
    const failure = await signOutForNuke();
    if (failure !== null) {
      left.push({
        what: "This device on your account",
        why: `${failure} Remove it from another device's account page.`,
      });
    }
  } catch (error) {
    left.push({
      what: "This device on your account",
      why: errorMessageOf(error),
    });
  }
  if (hostKind() === "app" && setsLoginItem()) {
    app.setLoginItemSettings({ openAtLogin: false });
  }
  writeNukeMarker(app.getPath("userData"), nukedPaths(app.getPath("logs")));
  return { left };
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
