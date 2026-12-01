// No imports so plain node scripts can load this without a bundler.
export const NODE_VERSION = "24.22.1";

export const NODE_DIST_DIR = "dist-node";
export const NODE_BINARY_NAME = "node";
export const NODE_LICENSE_NAME = "LICENSE";

export const NODE_ARCHIVE = {
  name: `node-v${NODE_VERSION}-linux-x64.tar.gz`,
  sha256: "eb6728e77c576a35162c122c45ccadf224d89ff00abc8dae46cc2897c6002d7c",
};

export const nodeDownloadUrl = () =>
  `https://nodejs.org/dist/v${NODE_VERSION}/${NODE_ARCHIVE.name}`;
