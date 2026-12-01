// Theme must be seeded before index.css and the providers evaluate, so each
// entry calls this before installing its bridge and importing the app.
import {
  DARK_THEME_IDS,
  type DarkTheme,
  DEFAULT_DARK_THEME,
  DEFAULT_LIGHT_THEME,
  LIGHT_THEME_IDS,
  type LightTheme,
} from "@shigomori/ui/lib/themes.ts";

function pickOf<Id extends string>(
  raw: string | null,
  ids: readonly Id[],
  fallback: Id,
): Id {
  return ids.includes(raw as Id) ? (raw as Id) : fallback;
}

export function storedClientConfig(): Record<string, unknown> {
  try {
    return JSON.parse(localStorage.getItem("sm.fakeHost.clientConfig") ?? "{}");
  } catch {
    // Corrupt storage reads as defaults.
    return {};
  }
}

// The page reloads to change a pose.
export const pose = new URLSearchParams(location.search);

export function applyPose(): void {
  const theme = pose.get("theme") === "dark" ? "dark" : "light";
  const doubutsu = pose.get("doubutsu") !== "0";
  const light: LightTheme = pickOf(
    pose.get("light"),
    LIGHT_THEME_IDS,
    DEFAULT_LIGHT_THEME,
  );
  const dark: DarkTheme = pickOf(
    pose.get("dark"),
    DARK_THEME_IDS,
    DEFAULT_DARK_THEME,
  );
  localStorage.setItem("shigomori.theme", theme);
  localStorage.setItem("shigomori.doubutsu", String(doubutsu));
  localStorage.setItem("shigomori.lightTheme", light);
  localStorage.setItem("shigomori.darkTheme", dark);
  // Posed over what the session saved, so a reload keeps the rest of the
  // client config.
  const stored = storedClientConfig();
  localStorage.setItem(
    "sm.fakeHost.clientConfig",
    JSON.stringify({
      ...stored,
      theme,
      doubutsu,
      lightTheme: light,
      darkTheme: dark,
    }),
  );
  const updatedFrom = pose.get("updatedFrom");
  if (updatedFrom !== null) {
    localStorage.setItem("shigomori.lastVersion", updatedFrom);
  }
  const root = document.getElementById("root");
  if (!root) return;
  root.classList.toggle("dark", theme === "dark");
  root.style.colorScheme = theme;
  root.classList.toggle("doubutsu", doubutsu);
  if (doubutsu) root.dataset.palette = theme === "dark" ? dark : light;
  else delete root.dataset.palette;
}
