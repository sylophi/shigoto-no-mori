import {
  createContext,
  use,
  useEffect,
  useLayoutEffect,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import {
  clientSetting,
  type ClientConfig,
  type Theme,
} from "@shigomori/contracts/schemas/config";
import {
  activeTheme,
  type DarkTheme,
  type DoubutsuPicks,
  type LightTheme,
  resolveDoubutsuPicks,
} from "@shigomori/ui/lib/themes.ts";
import { watchTheme } from "@shigomori/ui/root.tsx";
import {
  useClientConfigErrorToast,
  useClientConfigValue,
} from "../config/useClientConfig";
import { usePauseAnimationsOnBattery } from "./usePauseAnimationsOnBattery";
import { readStored, writeStored } from "@/lib/localStorage";
import { useWindowRoot } from "@/lib/themeRoot";
import { useApi } from "@/lib/runtime/pageApi";

export interface Look extends DoubutsuPicks {
  theme: Theme;
}

interface LookState {
  saved: Look;
  applied: Look;
  resolved: "light" | "dark";
  setOverride: (next: Partial<Look> | null) => void;
}

const LookContext = createContext<LookState | null>(null);
// Shared with web/public/boot-theme.js for first-paint theme restoration.
const STORAGE_KEYS = {
  theme: "shigomori.theme",
  doubutsu: "shigomori.doubutsu",
  light: "shigomori.lightTheme",
  dark: "shigomori.darkTheme",
} as const;

function lookOf(config: ClientConfig): Look {
  return {
    theme: clientSetting(config, "theme"),
    ...resolveDoubutsuPicks(config),
  };
}

function readBootHint(): Look {
  const theme = readStored(STORAGE_KEYS.theme);
  return {
    theme:
      theme === "light" || theme === "dark" || theme === "system"
        ? theme
        : "system",
    // Default is on: only an explicit "false" disables doubutsu before config
    // loads.
    ...resolveDoubutsuPicks({
      doubutsu: readStored(STORAGE_KEYS.doubutsu) !== "false",
      lightTheme:
        (readStored(STORAGE_KEYS.light) as LightTheme | null) ?? undefined,
      darkTheme:
        (readStored(STORAGE_KEYS.dark) as DarkTheme | null) ?? undefined,
    }),
  };
}

function getSystemTheme(): "light" | "dark" {
  return window.matchMedia("(prefers-color-scheme: dark)").matches
    ? "dark"
    : "light";
}

function useRootTheme(root: HTMLElement): "light" | "dark" {
  return useSyncExternalStore(
    (onChange) => watchTheme(root, onChange),
    () => (root.classList.contains("dark") ? "dark" : "light"),
  );
}

export function LookProvider({
  fromRoot,
  children,
}: {
  // When true (e.g. embedded frames), read the theme from root instead of
  // writing settings to it.
  fromRoot: boolean;
  children: ReactNode;
}) {
  const api = useApi();
  const root = useWindowRoot();
  const rootTheme = useRootTheme(root);
  useClientConfigErrorToast();
  // Read live rather than captured at mount so cache clears see the current
  // localStorage mirror.
  const { saved, isLoading } = useClientConfigValue((config, loading) => ({
    saved: loading ? readBootHint() : lookOf(config ?? {}),
    isLoading: loading,
  }));
  const [override, setOverrideState] = useState<Partial<Look> | null>(null);
  const setOverride = (next: Partial<Look> | null) => {
    setOverrideState((prev) => (next === null ? null : { ...prev, ...next }));
  };
  const applied: Look = {
    theme: override?.theme ?? saved.theme,
    doubutsu: override?.doubutsu ?? saved.doubutsu,
    light: override?.light ?? saved.light,
    dark: override?.dark ?? saved.dark,
  };
  usePauseAnimationsOnBattery();

  // Clear during render once saved catches up so no committed frame holds a
  // stale override.
  if (
    override !== null &&
    applied.theme === saved.theme &&
    applied.doubutsu === saved.doubutsu &&
    applied.light === saved.light &&
    applied.dark === saved.dark
  ) {
    setOverrideState(null);
  }

  const [systemTheme, setSystemTheme] = useState<"light" | "dark">(() =>
    getSystemTheme(),
  );
  useEffect(() => {
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const handler = (e: MediaQueryListEvent) => {
      setSystemTheme(e.matches ? "dark" : "light");
    };
    media.addEventListener("change", handler);
    return () => media.removeEventListener("change", handler);
  }, []);

  const resolved = fromRoot
    ? rootTheme
    : applied.theme === "system"
      ? systemTheme
      : applied.theme;
  const active = activeTheme(applied, resolved);

  // Runs before paint to avoid flashing the boot mirror. Native controls follow
  // color-scheme, not the class.
  useLayoutEffect(() => {
    if (fromRoot) return;
    root.classList.toggle("dark", resolved === "dark");
    root.style.setProperty("color-scheme", resolved);
    root.classList.toggle("doubutsu", applied.doubutsu);
    if (active) root.setAttribute("data-palette", active);
    else root.removeAttribute("data-palette");
  }, [fromRoot, root, resolved, applied.doubutsu, active]);

  useEffect(() => {
    if (!fromRoot)
      void api.run(api.window.previewTheme({ theme: applied.theme }));
  }, [fromRoot, applied.theme, api]);

  useEffect(() => {
    if (isLoading || fromRoot) return;
    writeStored(STORAGE_KEYS.theme, saved.theme);
    writeStored(STORAGE_KEYS.doubutsu, saved.doubutsu ? "true" : "false");
    writeStored(STORAGE_KEYS.light, saved.light);
    writeStored(STORAGE_KEYS.dark, saved.dark);
  }, [
    isLoading,
    fromRoot,
    saved.theme,
    saved.doubutsu,
    saved.light,
    saved.dark,
  ]);

  return (
    <LookContext value={{ saved, applied, resolved, setOverride }}>
      {children}
    </LookContext>
  );
}

export function useLook(): LookState {
  const ctx = use(LookContext);
  if (!ctx) {
    throw new Error("useLook must be used inside LookProvider");
  }
  return ctx;
}
