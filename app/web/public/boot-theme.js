// Runs before React so the first paint matches the user's choice. External,
// not inline, so the Content-Security-Policy stays at script-src 'self'.
// Keys must match STORAGE_KEYS in useLook.tsx, and the palette defaults
// packages/ui/src/lib/themes.ts.
(function () {
  var root = document.getElementById("root");
  try {
    var stored = localStorage.getItem("shigomori.theme") || "system";
    var dark =
      stored === "dark" ||
      (stored === "system" &&
        window.matchMedia("(prefers-color-scheme: dark)").matches);
    if (dark) root.classList.add("dark");
    root.style.colorScheme = dark ? "dark" : "light";
    // Doubutsu is on by default, mirroring readBootHint.
    if (localStorage.getItem("shigomori.doubutsu") !== "false") {
      root.classList.add("doubutsu");
      root.dataset.palette =
        localStorage.getItem(
          dark ? "shigomori.darkTheme" : "shigomori.lightTheme",
        ) || (dark ? "charcoal" : "cream");
    }
  } catch {
    // localStorage may be unavailable in some contexts: render light.
  }
  // The page's canvas is what a rubber band shows and what Safari tints its
  // toolbars from. The breakpoint must match useViewport.ts.
  if (root.dataset.shell === "web") {
    var style = getComputedStyle(root);
    var phone = root.getBoundingClientRect().width < 768;
    var canvas = phone
      ? style.getPropertyValue("--card")
      : style.backgroundColor;
    document.documentElement.style.backgroundColor = canvas;
    document.body.style.backgroundColor = canvas;
    if (phone) document.documentElement.style.overscrollBehaviorY = "none";
  }
})();
