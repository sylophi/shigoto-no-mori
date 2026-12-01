// Renderer CSP. Tight because the page holds the loopback token. Dev relaxes
// script and ws for Vite.

import { GITHUB_IMAGE_HOSTS } from "@shigomori/contracts/predicates/imageHosts";

export function rendererContentPolicy(options: {
  readonly clerkHost: string | null;
  readonly dev: boolean;
}): string {
  const clerk =
    options.clerkHost === null ? [] : [`https://${options.clerkHost}`];
  // Cloudflare Turnstile used by Clerk sign-up.
  const challenges = "https://challenges.cloudflare.com";
  const dev = (...sources: string[]) => (options.dev ? sources : []);
  const directives: Record<string, readonly string[]> = {
    "default-src": ["'self'"],
    "script-src": ["'self'", ...clerk, challenges, ...dev("'unsafe-inline'")],
    "style-src": ["'self'", "'unsafe-inline'"],
    "img-src": [
      "'self'",
      "data:",
      "https://img.clerk.com",
      ...GITHUB_IMAGE_HOSTS.flatMap((host) => [
        `https://${host}`,
        `https://*.${host}`,
      ]),
      // Redirect target for github.com/user-attachments/assets/<id>.
      "https://github-production-user-asset-6210df.s3.amazonaws.com",
    ],
    "media-src": ["'self'", "data:"],
    "font-src": ["'self'", "data:"],
    "connect-src": [
      "'self'",
      "ws://127.0.0.1:*",
      ...clerk,
      challenges,
      ...dev("ws://localhost:*"),
    ],
    "worker-src": ["'self'", "blob:"],
    "frame-src": [challenges],
    "object-src": ["'none'"],
    "base-uri": ["'self'"],
    "form-action": ["'none'"],
    "frame-ancestors": ["'none'"],
  };
  return Object.entries(directives)
    .map(([name, sources]) => `${name} ${sources.join(" ")}`)
    .join("; ");
}
