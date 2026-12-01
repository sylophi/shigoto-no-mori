// No imports so plain node scripts and forge.config.ts can load this directly.

// ds-store budgets 22pt for the pre-Big Sur title bar, leaving the content area
// 10pt shorter on macOS 27.
export const DMG_WINDOW = { width: 700, height: 460 } as const;
const DMG_TITLE_BAR_SHORTFALL = 10;

export const DMG_ART = {
  width: DMG_WINDOW.width,
  height: DMG_WINDOW.height - DMG_TITLE_BAR_SHORTFALL,
} as const;

export const DMG_ICON_SIZE = 128;

export const DMG_ICON_Y = 260;
export const DMG_APP_ICON = { x: 196, y: DMG_ICON_Y } as const;
export const DMG_APPS_ICON = { x: 504, y: DMG_ICON_Y } as const;

export const DMG_ART_DIR = "assets/dmg";

export function dmgBackgroundName(prerelease: boolean, scale: 1 | 2): string {
  return `background${prerelease ? "-prerelease" : ""}${scale === 2 ? "@2x" : ""}.png`;
}

// appdmg locates the @2x twin by filename, so pass only the 1x path.
export function dmgBackgroundFor(version: string): string {
  return `${DMG_ART_DIR}/${dmgBackgroundName(version.includes("-"), 1)}`;
}
