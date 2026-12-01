// Clerk's UI is outside doubutsu.css's selector contract, so this is its
// entire theming surface: keep it to theme tokens and eyeball all four
// modes when touching it.
import type { ClerkProviderProps } from "@clerk/react";

export const clerkAppearance: ClerkProviderProps["appearance"] = {
  variables: {
    colorPrimary: "var(--primary)",
    colorPrimaryForeground: "var(--primary-foreground)",
    colorBackground: "var(--card)",
    colorForeground: "var(--card-foreground)",
    colorNeutral: "var(--card-foreground)",
    colorMuted: "var(--muted)",
    colorMutedForeground: "var(--muted-foreground)",
    colorInput: "var(--secondary)",
    colorInputForeground: "var(--secondary-foreground)",
    // doubutsu sets --border transparent, while --input stays visible in all
    // four modes.
    colorBorder: "var(--input)",
    colorRing: "var(--ring)",
    colorDanger: "var(--destructive)",
    // Steps doubutsu.css remaps in both its light and dark blocks.
    colorSuccess: "var(--color-emerald-500)",
    colorWarning: "var(--color-amber-500)",
    // Clerk's default backdrop is a near-white scrim in dark modes.
    colorModalBackdrop: "rgb(0 0 0 / 0.4)",
    borderRadius: "var(--radius)",
    fontFamily: "var(--font-sans)",
  },
};
