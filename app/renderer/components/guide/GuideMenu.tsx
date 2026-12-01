import { useEffect, useEffectEvent } from "react";
import { guideChoicesKey } from "@shigomori/contracts/modules/guide";
import { navContract } from "@shigomori/contracts/modules/nav";
import { startGuide, useGuideChoices } from "@/hooks/useGuide";
import { useApi } from "@/lib/runtime/pageApi";

export function GuideMenu() {
  const api = useApi();
  const choices = useGuideChoices();
  // Once per list: `choices` is a fresh object per render.
  const shown = choices === undefined ? undefined : guideChoicesKey(choices);
  const tellMenu = useEffectEvent(() => {
    if (choices === undefined) return;
    // A menu that didn't take it keeps its last list until the next one.
    void api.run(api.menu.setGuideChoices(choices)).catch(() => {});
  });
  useEffect(() => tellMenu(), [api, shown]);
  useEffect(
    () =>
      api.listen(api.pushes(navContract, "showAround"), (start) =>
        startGuide(api, start),
      ),
    [api],
  );
  return null;
}
