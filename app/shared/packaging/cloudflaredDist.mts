// No imports so plain node scripts can load this without a bundler.
export const CLOUDFLARED_VERSION = "2026.10.4";

export const CLOUDFLARED_DIST_DIR = "dist-cloudflared";
export const CLOUDFLARED_BINARY_NAME = "cloudflared";

export const CLOUDFLARED_LICENSE = "Apache-2.0";
export const CLOUDFLARED_REPOSITORY =
  "https://github.com/cloudflare/cloudflared";

type CloudflaredAsset = { name: string; sha256: string };

const WINDOWS_X64: CloudflaredAsset = {
  name: "cloudflared-windows-amd64.exe",
  sha256: "411b16d40c8d872243efeb52c550053d00af0a8a97fbb32e730fb8aba429eaa8",
};

const ASSETS: Record<string, CloudflaredAsset> = {
  "darwin-arm64": {
    name: "cloudflared-darwin-arm64.tgz",
    sha256: "68b6bc4080ac1330234db2a9002d07f98b000537a1bd531a687b660d4160fa7f",
  },
  "darwin-x64": {
    name: "cloudflared-darwin-amd64.tgz",
    sha256: "f11fbef4207d715892331917dafd437f032cf4b7137ed64dea3008338c1c613d",
  },
  "linux-x64": {
    name: "cloudflared-linux-amd64",
    sha256: "ae5e8add7884b0531d66bbca4570d1de491ff6da51e4ebe7eb160cdf241d9e42",
  },
  "win32-x64": WINDOWS_X64,
  // Cloudflare publishes no Windows arm64 build, so arm64 runs x64 under
  // emulation.
  "win32-arm64": WINDOWS_X64,
};

export function cloudflaredAsset(
  platform: string,
  arch: string,
): CloudflaredAsset | null {
  return ASSETS[`${platform}-${arch}`] ?? null;
}

export function cloudflaredDownloadUrl(asset: CloudflaredAsset): string {
  return `${CLOUDFLARED_REPOSITORY}/releases/download/${CLOUDFLARED_VERSION}/${asset.name}`;
}
