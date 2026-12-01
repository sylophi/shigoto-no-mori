export function viteEnv(): Record<string, string | undefined> {
  // Keep as a direct import.meta.env member expression so Vite substitutes
  // values at build time.
  return import.meta.env as Record<string, string | undefined>;
}
