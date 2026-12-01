import {
  type ClientConfig,
  clientSetting,
  DEVICE_SETTINGS_DEFAULTS as DEFAULTS,
  type DeviceSettingsPatch,
  type GlobalConfig,
  type ShowDeviceIcons,
  type Theme,
  type ThemeRotation,
} from "@shigomori/contracts/schemas";
import {
  type DarkTheme,
  type LightTheme,
  resolveDoubutsuPicks,
} from "./themes.ts";

export interface ClientFormState {
  theme: Theme;
  doubutsu: boolean;
  lightTheme: LightTheme;
  darkTheme: DarkTheme;
  // The interval stays while rotation is off, until the form saves.
  themeRotation: boolean;
  themeRotationEvery: ThemeRotation;
  pauseAnimationsOnBattery: boolean;
  darkTerminals: boolean;
  terminalFontSize: number | undefined;
  widenForSideTerminals: boolean;
  // Whether extras show is villageLifeShows' call, never this field alone.
  villageLife: boolean;
  villageNews: boolean;
  markTerrierProjects: boolean;
  showDeviceIcons: ShowDeviceIcons;
  allowAgentWorking: boolean;
  markAgentsWaiting: boolean;
  notifyAgentWaiting: boolean;
  notifyAgentDone: boolean;
  inlineWorktrees: boolean;
  keybindings: Readonly<Record<string, string>>;
}

export type DeviceFormState = Required<DeviceSettingsPatch>;

const DEVICE_FIELDS = Object.keys(DEFAULTS) as (keyof DeviceFormState)[];

// Each default comes from the table its store omits it by, never respelled
// here.
export function fromClientConfig(clientConfig: ClientConfig): ClientFormState {
  const picks = resolveDoubutsuPicks(clientConfig);
  return {
    theme: clientSetting(clientConfig, "theme"),
    doubutsu: picks.doubutsu,
    lightTheme: picks.light,
    darkTheme: picks.dark,
    themeRotation: clientConfig.themeRotation !== undefined,
    themeRotationEvery: clientConfig.themeRotation ?? "launch",
    pauseAnimationsOnBattery: clientSetting(
      clientConfig,
      "pauseAnimationsOnBattery",
    ),
    darkTerminals: clientSetting(clientConfig, "darkTerminals"),
    terminalFontSize: clientConfig.terminalFontSize,
    widenForSideTerminals: clientSetting(clientConfig, "widenForSideTerminals"),
    villageLife: clientSetting(clientConfig, "villageLife"),
    villageNews: clientSetting(clientConfig, "villageNews"),
    markTerrierProjects: clientSetting(clientConfig, "markTerrierProjects"),
    showDeviceIcons: clientSetting(clientConfig, "showDeviceIcons"),
    allowAgentWorking: clientSetting(clientConfig, "allowAgentWorking"),
    markAgentsWaiting: clientSetting(clientConfig, "markAgentsWaiting"),
    notifyAgentWaiting: clientSetting(clientConfig, "notifyAgentWaiting"),
    notifyAgentDone: clientSetting(clientConfig, "notifyAgentDone"),
    inlineWorktrees: clientSetting(clientConfig, "inlineWorktrees"),
    keybindings: clientConfig.keybindings ?? {},
  };
}

export function fromDeviceConfig(config: GlobalConfig): DeviceFormState {
  const form = Object.fromEntries(
    DEVICE_FIELDS.map((key) => [key, config[key] ?? DEFAULTS[key]]),
  ) as DeviceFormState;
  // One canonical order, since useDirtyForm compares by JSON.stringify and
  // hiding is set-semantic.
  return { ...form, hiddenLaunchers: form.hiddenLaunchers.toSorted() };
}
