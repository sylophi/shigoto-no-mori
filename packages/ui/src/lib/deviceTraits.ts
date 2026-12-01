// A browser hosts no projects and serves no peer calls, so its rows carry
// neither a project strip nor the switches that expose a machine to the others.
import { hostsProjects } from "@shigomori/contracts/platform";
import { platformLabel } from "./platformLabel.ts";

export type DeviceTraits = {
  selfLabel: string;
  hostsProjects: boolean;
  exposable: boolean;
  // "" for an unknown version, until a peer's direct session welcome lands.
  spec: (appVersion: string) => string;
};

export { hostsProjects };

export function deviceTraits(platform: string): DeviceTraits {
  if (!hostsProjects(platform)) {
    return {
      selfLabel: "This browser",
      hostsProjects: false,
      exposable: false,
      // "Chrome on macOS" already names the OS, so it reads as the web client.
      spec: (appVersion) =>
        appVersion === "" ? "Web client" : `Web client v${appVersion}`,
    };
  }
  const os = platformLabel(platform);
  return {
    selfLabel: "This device",
    hostsProjects: true,
    exposable: true,
    spec: (appVersion) => (appVersion === "" ? os : `v${appVersion} on ${os}`),
  };
}
