// First, to pose the viewer's OS before the app reads it.
import { posedOnWindows } from "./viewer";
import { bootFakeHost } from "./boot";
import { installFakeHostBridge } from "./bridge";
import { applyPose } from "./pose";
import { exposeToLab } from "@/lib/runtime/labHandle";
import { pageRoot } from "@/lib/themeRoot";

applyPose();
if (posedOnWindows) pageRoot().dataset["sidebarSide"] = "right";

const page = installFakeHostBridge();
exposeToLab(page.api);
bootFakeHost(page);
