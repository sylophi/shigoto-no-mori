// No imports so plain node scripts and build configs can load this directly.
// Treat codesign's ad-hoc "-" identity as unsigned so ad-hoc bundles stay off
// the macOS keychain.
export function macSigningIdentity(
  env: Record<string, string | undefined>,
): string | null {
  const value = env.APPLE_SIGNING_IDENTITY?.trim() ?? "";
  return value === "" || value === "-" ? null : value;
}
