import disableNeedsReason from "./rules/disable-needs-reason.mts";
import effectFnServiceMethods from "./rules/effect-fn-service-methods.mts";
import effectNamespaceImports from "./rules/effect-namespace-imports.mts";
import noDoubleCast from "./rules/no-double-cast.mts";
import noNativeChoice from "./rules/no-native-choice.mts";
import noNativeTooltip from "./rules/no-native-tooltip.mts";
import noWallClock from "./rules/no-wall-clock.mts";
import uiWords from "./rules/ui-words.mts";
import type { Rule } from "./types.mts";

export default {
  meta: { name: "shigomori" },
  rules: {
    "disable-needs-reason": disableNeedsReason,
    "effect-fn-service-methods": effectFnServiceMethods,
    "effect-namespace-imports": effectNamespaceImports,
    "no-double-cast": noDoubleCast,
    "no-native-choice": noNativeChoice,
    "no-native-tooltip": noNativeTooltip,
    "no-wall-clock": noWallClock,
    "ui-words": uiWords,
  },
} satisfies { meta: { name: string }; rules: Record<string, Rule> };
