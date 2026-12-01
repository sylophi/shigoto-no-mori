import { Info } from "lucide-react";
import { ToggleRowView } from "../shared/ToggleRowView.tsx";
import { SimpleTooltip } from "../../primitives/tooltip.tsx";
import type { ReactNode } from "react";
import acNotice from "../../lib/acNotice.json";
import type { villageLifeRow } from "./villagerDataView.ts";

const AC_NOTICE = acNotice.notice;

export function VillageLifeSettingView({
  view,
  shows,
  onVillageLifeChange,
  villageNews,
  onVillageNewsChange,
  dataControl,
}: {
  view: ReturnType<typeof villageLifeRow>;
  // Locked, the row reads off whatever the stored value (villageLifeShows).
  shows: boolean;
  onVillageLifeChange: (next: boolean) => void;
  villageNews: boolean;
  onVillageNewsChange: (next: boolean) => void;
  dataControl: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
      <div className="min-w-0 flex-1 space-y-3">
        <ToggleRowView
          checked={shows}
          onCheckedChange={onVillageLifeChange}
          disabled={view.locked}
          label={
            <span className="inline-flex items-center gap-1.5">
              Village life
              {/* A button, so the icon is focusable and a click on it
                  doesn't flip the row's switch. */}
              <SimpleTooltip tip={AC_NOTICE} delay={0}>
                <button
                  type="button"
                  aria-label={AC_NOTICE}
                  onClick={(e) => e.preventDefault()}
                  className="inline-flex rounded-sm text-muted-foreground hover:text-foreground"
                >
                  <Info aria-hidden className="size-3.5" />
                </button>
              </SimpleTooltip>
            </span>
          }
          description={view.description}
        />
        <div className="pl-11">
          <ToggleRowView
            checked={shows && villageNews}
            onCheckedChange={onVillageNewsChange}
            disabled={!shows}
            label="Village news"
            description="Villagers say when they move in or out."
          />
        </div>
      </div>
      {dataControl}
    </div>
  );
}
