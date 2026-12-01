import { guideContract } from "@shigomori/contracts/modules/guide";
import type { Handlers } from "@shigomori/contracts/types";
import type { HandlerContext } from "@shared/ipc/transport";
import { onGuide } from "../../electron/guide";

export const guideHandlers: Handlers<typeof guideContract, HandlerContext> = {
  start: (start, { windowId }) => {
    if (windowId === undefined) throw new Error("Only a window has a guide.");
    return onGuide((guide) => guide.start(windowId, start));
  },
  read: (_, { windowId }) =>
    windowId === undefined ? null : onGuide((guide) => guide.read(windowId)),
  stop: async (_, { windowId }) => {
    if (windowId !== undefined) await onGuide((guide) => guide.end(windowId));
  },
};
