import { app, dialog } from "electron";
import { relaunchApp } from "./relaunch";

const RESTART = 0;
let quittingAfterFailedMove = false;

export function isQuittingAfterFailedMove(): boolean {
  return quittingAfterFailedMove;
}

export function showMoveFailed(reason: string): void {
  void dialog
    .showMessageBox({
      type: "error",
      message: "Couldn't move the data folder",
      detail: `${reason}\n\nThe data folder is still where it was. Restart the app to carry on with it there.`,
      buttons: ["Restart"],
      defaultId: RESTART,
      // Out-of-bounds id so dismissing the dialog falls into the quit branch.
      cancelId: RESTART + 1,
      noLink: true,
    })
    .then(({ response }) => {
      if (response === RESTART) {
        relaunchApp();
        return;
      }
      quittingAfterFailedMove = true;
      app.quit();
    });
}
