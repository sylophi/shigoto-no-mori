// Kept apart from .env.local so that file can be synced between checkouts
// without dragging one checkout's ports into another.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parseEnv } from "node:util";
import { appRoot } from "./appRoot.mts";

const FALLBACK_PORTS = {
  WEB_PORT: 5190,
  FAKE_HOST_PORT: 5191,
  FAKE_HOST_WEB_PORT: 5192,
};

type PortKey = "RENDERER_PORT" | keyof typeof FALLBACK_PORTS;

// A real env var of the same name wins over the provisioned one.
function provisionedPort(key: PortKey): string | undefined {
  if (process.env[key]) return process.env[key];
  try {
    const env = parseEnv(readFileSync(join(appRoot, ".env.ports"), "utf8"));
    return env[key] || undefined;
  } catch {
    return undefined;
  }
}

// Without one vite picks its own port.
export function rendererDevServerPort(): string | undefined {
  return provisionedPort("RENDERER_PORT");
}

export function rendererDevServerUrl(): string | undefined {
  const port = rendererDevServerPort();
  return port === undefined ? undefined : `http://localhost:${port}`;
}

// Whether a primary dev app (`pnpm start`) is running in this worktree.
export function rendererDevServerAnswers(): Promise<boolean> {
  const url = rendererDevServerUrl();
  if (url === undefined) return Promise.resolve(false);
  return fetch(url, { method: "HEAD", signal: AbortSignal.timeout(2000) }).then(
    () => true,
    () => false,
  );
}

export function fixedDevServerPort(key: keyof typeof FALLBACK_PORTS): number {
  return Number(provisionedPort(key) ?? FALLBACK_PORTS[key]);
}
