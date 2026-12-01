import { app } from "electron";
import type { AppPlace } from "@shared/packaging/bundledBinary.mts";

export function appPlace(): AppPlace {
  return {
    packaged: app.isPackaged,
    appPath: app.getAppPath(),
    resourcesPath: process.resourcesPath,
  };
}
