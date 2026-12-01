import { bootWeb } from "../../web/boot";
import { applyPose } from "./pose";
import { installFakeHostBridge } from "./bridge";
import { exposeToLab } from "@/lib/runtime/labHandle";

applyPose();

const page = installFakeHostBridge({ webShell: true });
exposeToLab(page.api);
bootWeb(page);
