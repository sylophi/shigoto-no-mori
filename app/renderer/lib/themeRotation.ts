// The client config's owner makes the launch's turn once however many
// windows ask.
import type * as AtomRegistry from "effect/reactivity/AtomRegistry";
import {
  clientConfigNow,
  whenClientConfigShows,
} from "@/hooks/config/useClientConfig";
import type { RendererApi } from "@/lib/runtime/pageApi";

const CHECK_MS = 60 * 1000;

const warn = (error: unknown) => console.warn("[themeRotation]", error);

// So the first frame wears the palette it moved to. When no rotation occurred,
// boot-theme.js and LookProvider's boot hint already carry the right palette.
async function turnAtLaunch(
  api: RendererApi,
  registry: AtomRegistry.AtomRegistry,
): Promise<void> {
  const stamp = await api
    .run(api.clientConfig.rotate({ launching: true }))
    .catch((error: unknown) => {
      warn(error);
      return null;
    });
  if (stamp === null) return;
  await whenClientConfigShows(
    registry,
    (config) => config.themeRotatedAt === stamp,
  );
}

// Settings holds the checks while open, so the palette stays put while
// its picks are being looked at.
let holds = 0;
export function holdThemeRotation(): () => void {
  holds += 1;
  return () => {
    holds -= 1;
  };
}

export function startThemeRotation(
  api: RendererApi,
  registry: AtomRegistry.AtomRegistry,
  signal: AbortSignal,
): Promise<void> {
  const checks = setInterval(() => {
    const every = clientConfigNow(registry)?.themeRotation;
    if (holds > 0 || every === undefined || every === "launch") return;
    void api.run(api.clientConfig.rotate({ launching: false })).catch(warn);
  }, CHECK_MS);
  signal.addEventListener("abort", () => clearInterval(checks));
  return turnAtLaunch(api, registry).catch(warn);
}
