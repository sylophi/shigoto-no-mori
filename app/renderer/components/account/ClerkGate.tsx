// Components under an absent provider must not call Clerk hooks, which the
// account UI's status.configured gates guarantee.
import { type ComponentType, type ReactNode, useEffect, useState } from "react";
import type { ClerkProviderProps } from "@clerk/react";
import { clerkAppearance } from "@/lib/clerkAppearance";
import { useWindowRoot } from "@/lib/themeRoot";
import { watchTheme } from "@shigomori/ui/root.tsx";
import { ClerkAccountSync } from "./ClerkAccountSync";
import { CodeSignInDialog } from "./CodeSignInDialog";
import { useApi } from "@/lib/runtime/pageApi";

export type ClerkProviderComponent = ComponentType<{
  publishableKey: string;
  appearance: ClerkProviderProps["appearance"];
  telemetry: ClerkProviderProps["telemetry"];
  children: ReactNode;
}>;

export function ClerkGate({
  Provider,
  children,
}: {
  Provider: ClerkProviderComponent;
  children: ReactNode;
}) {
  const api = useApi();
  const publishableKey = api.clerkPublishableKey;
  const appearance = useThemedAppearance();
  if (!publishableKey) return children;
  return (
    // No telemetry: the window's CSP refuses its host.
    <Provider
      publishableKey={publishableKey}
      appearance={appearance}
      telemetry={false}
    >
      <ClerkAccountSync />
      <CodeSignInDialog />
      {children}
    </Provider>
  );
}

// Clerk mounts its modal on the body, outside the theme root the tokens live
// on, so token references are resolved against the root and passed as values.
function useThemedAppearance(): ClerkProviderProps["appearance"] {
  const root = useWindowRoot();
  const [appearance, setAppearance] = useState(() => resolvedAppearance(root));
  useEffect(
    () => watchTheme(root, () => setAppearance(resolvedAppearance(root))),
    [root],
  );
  return appearance;
}

function resolvedAppearance(
  root: HTMLElement,
): ClerkProviderProps["appearance"] {
  const style = getComputedStyle(root);
  const variables = Object.fromEntries(
    Object.entries(clerkAppearance?.variables ?? {}).map(([key, value]) => [
      key,
      typeof value === "string"
        ? value.replace(
            /var\((--[\w-]+)\)/g,
            (reference, name: string) =>
              style.getPropertyValue(name).trim() || reference,
          )
        : value,
    ]),
  );
  return { ...clerkAppearance, variables };
}
