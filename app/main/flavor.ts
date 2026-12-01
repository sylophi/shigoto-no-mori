import { app } from "electron";
import {
  type Flavor,
  type FlavorNames,
  flavorNames,
} from "@shigomori/engine/flavor";

export const flavor: Flavor = app.isPackaged ? __SM_PACKAGED_FLAVOR__ : "dev";

export const names: FlavorNames = flavorNames(flavor);
