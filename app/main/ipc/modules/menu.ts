import type { menuContract } from "@shigomori/contracts/modules/menu";
import type { Handlers } from "@shigomori/contracts/types";
import type { HandlerContext } from "@shared/ipc/transport";
import {
  setChords,
  setGuideChoices,
  setLaunchToolsEnabled,
} from "../../electron/menu";

export const menuHandlers: Handlers<typeof menuContract, HandlerContext> = {
  setLaunchToolsEnabled: ({ enabled, entries }, { windowId }) => {
    if (windowId !== undefined) {
      setLaunchToolsEnabled(windowId, enabled, entries);
    }
  },
  setChords: ({ chords }, { windowId }) => {
    if (windowId !== undefined) setChords(windowId, chords);
  },
  setGuideChoices: (choices, { windowId }) => {
    if (windowId !== undefined) setGuideChoices(windowId, choices);
  },
};
