// The sheet reads the pose as it evaluates, so it comes in after applyPose.
import "./villager-icons.css";
import { installFakeHostBridge } from "./bridge";
import { applyPose } from "./pose";

applyPose();
const { api } = installFakeHostBridge({ villageLife: true });
void import("./villagerSheet").then(({ mountVillagerSheet }) =>
  mountVillagerSheet(api),
);
