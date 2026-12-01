import { DEEP_LINK_HOST } from "@shared/packaging/rendererScheme.mts";
import { rendererScheme } from "./clerk";

export function deepLinkRoute(url: string): string | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (
    parsed.protocol !== `${rendererScheme()}:` ||
    parsed.host !== DEEP_LINK_HOST
  ) {
    return null;
  }
  return parsed.pathname;
}

export function deepLinkRouteIn(argv: readonly string[]): string | null {
  for (const arg of argv) {
    const route = deepLinkRoute(arg);
    if (route !== null) return route;
  }
  return null;
}
