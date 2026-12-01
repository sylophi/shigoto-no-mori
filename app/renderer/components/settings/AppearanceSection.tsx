import type { Dispatch, SetStateAction } from "react";
import type { ClientFormState } from "@shigomori/ui/lib/settingsForm.ts";
import {
  DARK_THEMES,
  type DarkTheme,
  darkTwin,
  LIGHT_THEMES,
  type LightTheme,
  lightTwin,
} from "@shigomori/ui/lib/themes.ts";
import { batterySupported } from "@/hooks/ui/usePauseAnimationsOnBattery";
import { useLook } from "@/hooks/ui/useLook";
import { usePhoneLayout } from "@/hooks/ui/useViewport";
import { useHasLocalHost } from "@/lib/localHost";
import { AppearanceSectionView } from "@shigomori/ui/views/settings/AppearanceSectionView.tsx";
import { ThemePicker } from "./ThemePicker";
import { VillageLifeSetting } from "./VillageLifeSetting";

export function AppearanceSection({
  form,
  setForm,
}: {
  form: ClientFormState;
  setForm: Dispatch<SetStateAction<ClientFormState>>;
}) {
  const hasLocalHost = useHasLocalHost();
  const phone = usePhoneLayout();
  const { setOverride } = useLook();

  const pickPair = (lightTheme: LightTheme, darkTheme: DarkTheme) => {
    setForm((prev) => ({ ...prev, lightTheme, darkTheme }));
    setOverride({ light: lightTheme, dark: darkTheme });
  };
  const pickLightTheme = (lightTheme: LightTheme) => {
    if (form.themeRotation) return pickPair(lightTheme, darkTwin(lightTheme));
    setForm((prev) => ({ ...prev, lightTheme }));
    setOverride({ light: lightTheme });
  };
  const pickDarkTheme = (darkTheme: DarkTheme) => {
    if (form.themeRotation) return pickPair(lightTwin(darkTheme), darkTheme);
    setForm((prev) => ({ ...prev, darkTheme }));
    setOverride({ dark: darkTheme });
  };

  return (
    <AppearanceSectionView
      form={form}
      setForm={setForm}
      onPick={(theme) => {
        setForm((prev) => ({ ...prev, theme }));
        setOverride({ theme });
      }}
      onDoubutsuChange={(doubutsu) => {
        setForm((prev) => ({ ...prev, doubutsu }));
        setOverride({ doubutsu });
      }}
      onThemeRotationChange={(themeRotation) => {
        setForm((prev) => ({ ...prev, themeRotation }));
        if (themeRotation) pickPair(form.lightTheme, darkTwin(form.lightTheme));
      }}
      // The type scale's text-xs, the terminals' own (phone.css).
      defaultTerminalFontSize={phone ? 14 : 12}
      battery={batterySupported}
      lightPalette={
        <ThemePicker
          appearance="light"
          options={LIGHT_THEMES}
          value={form.lightTheme}
          onChange={pickLightTheme}
          disabled={!form.doubutsu}
        />
      }
      darkPalette={
        <ThemePicker
          appearance="dark"
          options={DARK_THEMES}
          value={form.darkTheme}
          onChange={pickDarkTheme}
          disabled={!form.doubutsu}
        />
      }
      // Desktop only: the villager data lives in this device's data dir.
      villageLife={
        hasLocalHost && <VillageLifeSetting form={form} setForm={setForm} />
      }
    />
  );
}
