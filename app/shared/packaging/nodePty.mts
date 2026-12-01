// No imports so plain node scripts can load this without a bundler.
export const NODE_PTY_PACKAGE = "node_modules/node-pty";
export const NODE_PTY_PREBUILDS = `${NODE_PTY_PACKAGE}/prebuilds`;
export const NODE_PTY_ADDON = "pty.node";
export const NODE_PTY_BUILT_ADDON = `${NODE_PTY_PACKAGE}/build/Release/${NODE_PTY_ADDON}`;
export const NODE_PTY_SPAWN_HELPER = "spawn-helper";
export const NODE_PTY_CONPTY_ADDON = "conpty.node";

export function nodePtyPrebuildDir(platform: string, arch: string): string {
  return `${NODE_PTY_PREBUILDS}/${platform}-${arch}`;
}
