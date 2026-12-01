// Fontsource lists a .woff fallback after every .woff2, which every target
// browser skips, so the fallbacks (about 10 MB) would ship unused.
export function woff2Only() {
  return {
    postcssPlugin: "shigomori-woff2-only",
    Declaration: {
      src(decl: { value: string }) {
        decl.value = decl.value
          .split(/,\s*(?=url\()/)
          .filter((source) => !/format\(["']woff["']\)/.test(source))
          .join(", ");
      },
    },
  };
}
woff2Only.postcss = true as const;
