import type { JSHandle, Page } from "playwright-core";
import type { RendererApi } from "../../renderer/lib/runtime/pageApi.tsx";

// Self-contained: Playwright sends its source. Throws until the window has
// handed the api over.
function findPageApi(): RendererApi {
  const api = window.__smLab?.api;
  if (api === undefined) throw new Error("no page api in this window yet");
  return api;
}

export function pageApi(page: Page): Promise<JSHandle<RendererApi>> {
  return page.evaluateHandle(findPageApi);
}

export async function withPageApi<T>(
  page: Page,
  fn: (api: RendererApi) => T | Promise<T>,
): Promise<T> {
  return await (await pageApi(page)).evaluate(fn);
}
