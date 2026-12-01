// Its own module so the device kind catalog can read the browser label
// without an import cycle.

export const WEB_PLATFORM = "web";

export function hostsProjects(platform: string): boolean {
  return platform !== WEB_PLATFORM;
}
