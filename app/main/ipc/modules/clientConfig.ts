import { clientConfigContract } from "@shigomori/contracts/modules/clientConfig";
import type { Handlers, ViewHandlers } from "@shigomori/contracts/types";
import {
  clientConfigChanges,
  patchClientConfig,
  readClientConfigSync,
  rotatePalette,
} from "../../electron/clientConfig";

export const clientConfigHandlers: Handlers<typeof clientConfigContract> = {
  read: () => readClientConfigSync(),
  patch: async ({ set, clear }) => {
    await patchClientConfig(set, clear);
  },
  rotate: ({ launching }) => rotatePalette(launching),
};

export const clientConfigViews: ViewHandlers<
  typeof clientConfigContract,
  never
> = {
  watch: () => clientConfigChanges,
};
