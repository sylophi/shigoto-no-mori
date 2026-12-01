import type { ITheme } from "@xterm/xterm";

// xterm can't read the theme from CSS, so tokens resolve through probe
// elements' computed `color`. Callers re-read on every theme root change.
const ANSI_BASES = [
  "black",
  "red",
  "green",
  "yellow",
  "blue",
  "magenta",
  "cyan",
  "white",
] as const;
type AnsiBase = (typeof ANSI_BASES)[number];

type ThemeColorKey = Exclude<keyof ITheme, "extendedAnsi">;

// xterm only accepts canvas-parsed colors when fully opaque, so oklch and the
// translucent selection go through a canvas into #rrggbb[aa].
let scratch: CanvasRenderingContext2D | null = null;
function toHex(color: string, doc: Document): string {
  if (!scratch) {
    const canvas = doc.createElement("canvas");
    canvas.width = 1;
    canvas.height = 1;
    scratch = canvas.getContext("2d", { willReadFrequently: true });
    if (!scratch) return color;
  }
  scratch.clearRect(0, 0, 1, 1);
  scratch.fillStyle = color;
  scratch.fillRect(0, 0, 1, 1);
  const [r = 0, g = 0, b = 0, a = 0] = scratch.getImageData(0, 0, 1, 1).data;
  const parts = a === 255 ? [r, g, b] : [r, g, b, a];
  return `#${parts.map((v) => v.toString(16).padStart(2, "0")).join("")}`;
}

export function readTerminalTheme(host: HTMLElement): ITheme {
  const entries: Array<[ThemeColorKey, string]> = [
    ["background", "var(--card)"],
    ["foreground", "var(--foreground)"],
    ["cursor", "var(--foreground)"],
    ["cursorAccent", "var(--card)"],
    ["selectionBackground", "var(--terminal-selection)"],
    [
      "scrollbarSliderBackground",
      "color-mix(in oklab, var(--foreground) 25%, transparent)",
    ],
    [
      "scrollbarSliderHoverBackground",
      "color-mix(in oklab, var(--foreground) 40%, transparent)",
    ],
    [
      "scrollbarSliderActiveBackground",
      "color-mix(in oklab, var(--foreground) 50%, transparent)",
    ],
  ];
  for (const base of ANSI_BASES) {
    const bright =
      `bright${base.charAt(0).toUpperCase()}${base.slice(1)}` as `bright${Capitalize<AnsiBase>}`;
    entries.push([base, `var(--ansi-${base})`]);
    entries.push([bright, `var(--ansi-bright-${base})`]);
  }
  // All probes go in before any is read: interleaving writes and
  // computed-style reads would force a style recalculation per color.
  const doc = host.ownerDocument;
  const fragment = doc.createDocumentFragment();
  const probes = entries.map(([key, expr]) => {
    const probe = doc.createElement("span");
    probe.style.display = "none";
    probe.style.color = expr;
    fragment.append(probe);
    return { key, probe };
  });
  host.append(fragment);
  const theme: ITheme = {};
  const view = doc.defaultView;
  for (const { key, probe } of probes) {
    const color = view?.getComputedStyle(probe).color;
    if (color) theme[key] = toHex(color, doc);
  }
  for (const { probe } of probes) probe.remove();
  return theme;
}

// Two reads of the same theme give equal (not identical) objects, and
// xterm repaints everything for any new theme object.
export function sameTheme(a: ITheme, b: ITheme): boolean {
  const keys = Object.keys(a) as ThemeColorKey[];
  return (
    keys.length === Object.keys(b).length && keys.every((k) => a[k] === b[k])
  );
}
