export const CODE_THEME = {
  theme: { dark: "pierre-dark", light: "pierre-light" } as const,
  // Every row background derives from `--diffs-bg`, so this one variable
  // recolors the surface. The library's always-on scroll and gutter would
  // give every block an empty bar where the platform draws classic bars.
  // The find's highlights need rules of their own inside the shadow root.
  unsafeCSS: `:host { --diffs-bg: var(--background); --diffs-overflow-override: auto; } [data-code] { scrollbar-gutter: auto; } ::highlight(find) { background-color: var(--find-match); } ::highlight(find-current) { background-color: var(--find-current); }`,
};

// In pixels, and numbers rather than CSS because the diff pane's
// virtualizer places undrawn rows by them too (DiffPageView's DIFF_METRICS).
export const CODE_LINE_HEIGHT = 18;
export const CODE_GAP_BLOCK = 4;

// Custom and inherited properties reach through the library's shadow DOM.
export const CODE_STYLE = {
  "--diffs-font-family": "var(--font-mono)",
  fontVariantLigatures: "none",
  "--diffs-font-size": "12px",
  "--diffs-line-height": `${CODE_LINE_HEIGHT}px`,
  "--diffs-gap-block": `${CODE_GAP_BLOCK}px`,
  "--diffs-gap-inline": "6px",
} as React.CSSProperties;
