// The one place the OS is read (the no-process-platform lint rule). Use a
// table every OS is placed in, so a new OS is a type error at each place
// that differs.
export type Platform = "darwin" | "linux" | "win32";

// Read when first asked, so a module that only imports this loads in a browser.
export const current = (): Platform => {
  const os = process.platform;
  if (os !== "darwin" && os !== "linux" && os !== "win32") {
    throw new Error(
      `Shigoto no Mori runs on macOS, Linux and Windows, not ${os}.`,
    );
  }
  return os;
};

export const byPlatform = <Cases extends { readonly [P in Platform]: unknown }>(
  cases: Cases,
): Cases[Platform] => cases[current()];

type Family = "posix" | "windows";

const FAMILIES: { readonly [P in Platform]: Family } = {
  darwin: "posix",
  linux: "posix",
  win32: "windows",
};

export const byFamily = <Cases extends { readonly [F in Family]: unknown }>(
  cases: Cases,
): Cases[Family] => cases[FAMILIES[current()]];

type HostKind = "app" | "headless";

const HOST_KINDS: { readonly [P in Platform]: HostKind } = {
  darwin: "app",
  linux: "headless",
  win32: "app",
};

export const hostKind = (): HostKind => HOST_KINDS[current()];

export const byHostKind = <Cases extends { readonly [K in HostKind]: unknown }>(
  cases: Cases,
): Cases[HostKind] => cases[hostKind()];
