// Handed over only in a dev build or when the app was started for the
// lab. No module of the app reads it.
import type { RendererApi } from "./pageApi";

export function exposeToLab(api: RendererApi): void {
  window.__smLab = { api };
}
