// Installer art painted from the app's own doubutsu.css, so it can't
// drift. The script that runs under electron has to be CommonJS (.cts):
// an ESM main process never sees Electron's `ready` event fire.
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import electron, { type BrowserWindow } from "electron";

const SCRIPTS = join(import.meta.dirname, "..");

export function paintArt(
  page: string,
  size: { readonly width: number; readonly height: number },
  paint: (win: BrowserWindow) => Promise<void>,
): void {
  // A terminal launched from an Electron app exports ELECTRON_RUN_AS_NODE=1,
  // which makes the electron binary behave as plain node.
  if (process.env.ELECTRON_RUN_AS_NODE) {
    const { status } = spawnSync(process.execPath, process.argv.slice(1), {
      stdio: "inherit",
      env: { ...process.env, ELECTRON_RUN_AS_NODE: "" },
    });
    process.exit(status ?? 1);
  }

  const { app, BrowserWindow } = electron;

  // Otherwise the art would depend on the rendering display's scale factor.
  app.commandLine.appendSwitch("force-device-scale-factor", "1");

  app
    .whenReady()
    .then(async () => {
      // One window per run: a second BrowserWindow fails to load at all.
      const win = new BrowserWindow({
        ...size,
        useContentSize: true,
        show: false,
        frame: false,
        webPreferences: {
          // A hidden window otherwise stops driving frames, which a capture
          // waits on.
          backgroundThrottling: false,
          // The page loads the stylesheet and webfont from elsewhere in the
          // repo.
          webSecurity: false,
        },
      });
      await win.loadFile(join(SCRIPTS, page));
      await paint(win);
      process.exit(0);
    })
    .catch((error: unknown) => {
      console.error(error);
      process.exit(1);
    });
}

// The resize resamples even at the same size, so the committed art holds
// its pixels only with it in.
export async function capture(
  win: BrowserWindow,
  settleMs: number,
): Promise<Buffer> {
  await new Promise((resolve) => setTimeout(resolve, settleMs));
  const [width = 0, height = 0] = win.getContentSize();
  const image = await win.webContents.capturePage();
  return image.resize({ width, height, quality: "best" }).toPNG();
}
