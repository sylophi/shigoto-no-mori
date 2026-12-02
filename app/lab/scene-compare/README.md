# Scene comparison

Shows how a change affects the app's appearance. Every scene in [`packages/ui/src/scenes`](../../../packages/ui/src/scenes) and every posed window in [`fake-host/windows.ts`](../fake-host/windows.ts) is drawn in light and dark themes, each at the size it represents (the desktop app, the web app on a phone, or an individual part), once from the working tree and once from a base ref. Any pairs that differ go into a report. A scene draws views alone, and a posed window is the real app on the fake host, so the windows are where a change to a container or a hook shows.

```sh
pnpm scenes:compare                      # against origin/main
pnpm scenes:compare --base HEAD~1        # any ref git resolves: a branch, a tag, a SHA
pnpm scenes:compare --threshold 50       # pixels a pair may differ by (20)
```

Fetch first, because the script compares against the base ref as it exists locally.

The script checks out the base ref into a temporary git worktree and installs its dependencies (if the base ref's postinstall copies file icons via `copy-material-icons.mts`, the script runs that too, because installs run without lifecycle scripts). It starts both fake-host servers on free ports and drives system Chrome (`playwright-core`, `channel: "chrome"`). Each side's list is read from its own viewer (`/scenes.html`), so a base from before a scene or a window existed is compared on what both sides have. A shot is named for its kind and its name (`light-scene-worktreePage`, `dark-window-firstRun`), and a scene and a window of one name are two shots: a scene turned into a window shows as one removed and one new, never as a pair. A scene loads from the viewer (`/scenes.html?scene=<name>&theme=<theme>`). A window loads its pose on the fake host, then the script runs its steps (a click, a key, typed text, a `window.fakeHost` call, or a wait for text) with Playwright. Either way the capture is of the theme root, with reduced motion enabled and animations disabled. Every load starts with the page's storage emptied, so a window never opens on what the shot before left there (a sidebar view, a recent worktree).

**The page's clock is the script's.** Every page starts at the same instant (`NOW` in [`compare.mts`](compare.mts)) with its clock stopped, and time passes in it only when the script moves it: a second after the load, a second after each step, and for as long as an `expect` step waits for its text. So what a page says about time is the same on both sides and from one run to the next, and whatever runs on a timer (the posed mirror's cycle, a toast) stays where the last step left it while the shot is taken. An `expect` moves the clock at most 30 seconds, after which only real time passes for a part still loading, so a state further off than that (the first health check, a minute after the app starts) cannot be reached by waiting for it. The clock starts moving once the page has loaded and mounted, so a page whose first mount waits on a timer never comes up, and its shot fails.

**A cancelled load is loaded again.** With two pages loading at once the browser now and then cancels every module request of one of them and leaves it blank. The script loads that page again, up to three times, and the report lists each time under "Loaded again". A page that comes up blank with nothing cancelled is the app failing to start, and its shot fails. So does a blank page that threw as it started, whatever was cancelled beside it. The dev server's reload socket is replaced with a silent one for the run, because Vite's client takes the cancelled requests for a lost server and reloads the page under the shot.

A pixel counts as changed when any channel moves by more than 16 out of 255, and a pair differs when more than the threshold of its pixels changed. The default threshold of 20 sits above minor anti-aliasing shifts on fonts or rounded edges between runs. Any change in dimensions counts as a difference in every pixel. The temporary base checkout, both servers, and the browser are all cleaned up at the end, including on Ctrl-C.

**The terminal is masked.** Headless Chrome renders xterm's WebGL canvas blank, so the comparison covers the terminal's canvas with a solid box on both sides while still comparing the rest of those scenes.

**The report** is written to `report/report.md` beside this file (gitignored). For each differing pair, it lists the changed pixel count and links three images: the base, the head, and a diff highlighting changed pixels in red over a faded base. It also lists scenes and windows that exist on only one side, which are not compared, and any shot that could not be taken (a step that found nothing to act on, for one). The script exits 1 when any pair differs.

**In CI**, it runs only on demand: trigger the Scenes workflow ([`.github/workflows/scenes.yml`](../../../.github/workflows/scenes.yml)) from the Actions tab with the base ref as its input, and it uploads the report as the `scene-comparison` artifact. Nothing runs it automatically on a commit or a pull request.

A run takes about two and a half minutes on a laptop and about ten minutes on a GitHub runner, where each server's first load is slow.
