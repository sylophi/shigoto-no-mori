import type { Dispatch, ReactNode, SetStateAction } from "react";
import { Moon, Sun, SunMoon } from "lucide-react";
import { SegmentedControl } from "../../primitives/segmented-control.tsx";
import { SectionHeading } from "../../primitives/section-heading.tsx";
import type { Theme, ThemeRotation } from "@shigomori/contracts/schemas";
import { ToggleRowView } from "../shared/ToggleRowView.tsx";
import { cn } from "../../lib/utils.ts";
import type { ClientFormState } from "../../lib/settingsForm.ts";
import { fieldSetter } from "../../hooks/useDirtyForm.ts";

const THEMES: { value: Theme; label: string; Icon: typeof Sun }[] = [
  { value: "light", label: "Light", Icon: Sun },
  { value: "dark", label: "Dark", Icon: Moon },
  { value: "system", label: "System", Icon: SunMoon },
];

const TERMINAL_FONT_SIZES = [10, 11, 12, 13, 14, 16, 18];

const ROTATIONS: { value: ThemeRotation; label: string }[] = [
  { value: "launch", label: "Each launch" },
  { value: "hourly", label: "Hourly" },
  { value: "daily", label: "Daily" },
  { value: "weekly", label: "Weekly" },
];

export function AppearanceSectionView({
  form,
  setForm,
  onPick,
  onDoubutsuChange,
  onThemeRotationChange,
  defaultTerminalFontSize,
  battery,
  lightPalette,
  darkPalette,
  villageLife,
}: {
  form: ClientFormState;
  setForm: Dispatch<SetStateAction<ClientFormState>>;
  onPick: (theme: Theme) => void;
  onDoubutsuChange: (next: boolean) => void;
  onThemeRotationChange: (next: boolean) => void;
  defaultTerminalFontSize: number;
  battery: boolean;
  lightPalette: ReactNode;
  darkPalette: ReactNode;
  villageLife: ReactNode;
}) {
  const { doubutsu, themeRotation, terminalFontSize } = form;
  const setField = fieldSetter(setForm);
  const options = THEMES.map(({ value, label, Icon }) => ({
    value,
    label: (
      <>
        <Icon className="size-3.5" />
        {label}
      </>
    ),
  }));
  return (
    <section className="space-y-3">
      <SectionHeading className="mb-1">Theme</SectionHeading>
      <SegmentedControl
        aria-label="Theme"
        value={form.theme}
        onChange={onPick}
        options={options}
        optionClassName="px-3 py-1.5 text-xs"
      />
      <div className={cn("space-y-3", !doubutsu && "pointer-events-none")}>
        <PaletteRow label="Light palette" disabled={!doubutsu}>
          {lightPalette}
        </PaletteRow>
        <PaletteRow label="Dark palette" disabled={!doubutsu}>
          {darkPalette}
        </PaletteRow>
        <ToggleRowView
          checked={themeRotation}
          onCheckedChange={onThemeRotationChange}
          disabled={!doubutsu}
          label="Rotate palettes"
        />
        <div className="pl-11">
          <SegmentedControl
            aria-label="Rotate palettes"
            value={form.themeRotationEvery}
            onChange={setField("themeRotationEvery")}
            options={ROTATIONS}
            disabled={!doubutsu || !themeRotation}
            optionClassName="px-3 py-1.5 text-xs"
          />
        </div>
      </div>
      <ToggleRowView
        checked={!doubutsu}
        onCheckedChange={(boring) => onDoubutsuChange(!boring)}
        label="Boring mode"
        description="Plain, neutral look without the Doubutsu theme."
      />
      <ToggleRowView
        checked={form.darkTerminals}
        onCheckedChange={setField("darkTerminals")}
        label="Always dark terminals"
      />
      <div className="space-y-2">
        <p className="text-sm">Terminal font size</p>
        <SegmentedControl
          aria-label="Terminal font size"
          value={String(terminalFontSize ?? defaultTerminalFontSize)}
          onChange={(next) =>
            setField("terminalFontSize")(
              Number(next) === defaultTerminalFontSize
                ? undefined
                : Number(next),
            )
          }
          options={TERMINAL_FONT_SIZES.map((px) => ({
            value: String(px),
            label: px === defaultTerminalFontSize ? `${px} (Default)` : px,
          }))}
          optionClassName="px-2.5 py-1.5 text-xs whitespace-nowrap tabular-nums"
        />
      </div>
      {battery && (
        <ToggleRowView
          checked={form.pauseAnimationsOnBattery}
          onCheckedChange={setField("pauseAnimationsOnBattery")}
          disabled={!doubutsu}
          label="Pause always-on animations on battery"
          description="The drifting wallpaper redraws the window every frame. It picks up again when plugged in."
        />
      )}
      {villageLife}
    </section>
  );
}

function PaletteRow({
  label,
  disabled,
  children,
}: {
  label: string;
  disabled: boolean;
  children: ReactNode;
}) {
  return (
    <div className="space-y-1">
      <p
        className={cn(
          "text-xs text-muted-foreground",
          disabled && "opacity-50",
        )}
      >
        {label}
      </p>
      {children}
    </div>
  );
}
