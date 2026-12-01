export type BrowserHints = {
  brands?: readonly string[];
  brave?: boolean;
};

export function browserHintsOf(nav: Navigator): BrowserHints {
  const withHints = nav as Navigator & {
    userAgentData?: { brands?: { brand: string }[] };
    brave?: unknown;
  };
  return {
    brands: withHints.userAgentData?.brands?.map((entry) => entry.brand),
    brave: withHints.brave !== undefined,
  };
}

const BRAND_LABELS: Record<string, string> = {
  "Google Chrome": "Chrome",
  "Microsoft Edge": "Edge",
};

// Chromium pads userAgentData.brands with GREASE entries like "Not A;Brand".
const GREASE = /not.?a.?brand/i;

function brandLabel(brands: readonly string[] | undefined): string | null {
  for (const brand of brands ?? []) {
    if (brand === "Chromium" || GREASE.test(brand)) continue;
    return BRAND_LABELS[brand] ?? brand;
  }
  return null;
}

// Specific tokens first: Edge/Opera include "Chrome", WebKit browsers include
// "Safari".
const BROWSERS: readonly [pattern: RegExp, label: string][] = [
  [/Edg\//, "Edge"],
  [/OPR\//, "Opera"],
  [/Firefox\//, "Firefox"],
  [/Chrome\//, "Chrome"],
  [/Safari\//, "Safari"],
];

// Specific platforms first: iPad/iPhone include "Mac OS X", Android includes
// "Linux".
const PLATFORMS: readonly [pattern: RegExp, label: string][] = [
  [/iPad/, "iPad"],
  [/iPhone/, "iPhone"],
  [/Android/, "Android"],
  [/Mac OS X|Macintosh/, "macOS"],
  [/Windows/, "Windows"],
  [/CrOS/, "ChromeOS"],
  [/Linux/, "Linux"],
];

function firstMatch(
  table: readonly [RegExp, string][],
  userAgent: string,
): string | null {
  for (const [pattern, label] of table) {
    if (pattern.test(userAgent)) return label;
  }
  return null;
}

export function defaultWebDeviceName(
  userAgent: string,
  hints: BrowserHints = {},
): string {
  const browser =
    (hints.brave === true ? "Brave" : null) ??
    brandLabel(hints.brands) ??
    firstMatch(BROWSERS, userAgent) ??
    "Browser";
  const platform = firstMatch(PLATFORMS, userAgent);
  return platform === null ? browser : `${browser} on ${platform}`;
}
