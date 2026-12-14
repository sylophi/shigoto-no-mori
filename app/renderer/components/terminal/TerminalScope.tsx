import type { ReactNode } from "react";
import { clientSetting } from "@shigomori/contracts/schemas";
import { activeTheme } from "@shigomori/ui/lib/themes.ts";
import { TerminalScopeView } from "@shigomori/ui/views/terminal/TerminalScopeView.tsx";
import { useClientConfigValue } from "@/hooks/config/useClientConfig";
import { useLook } from "@/hooks/ui/useLook";

// Always a root, so a terminal watching it re-themes in place.
export function TerminalScope({
  className,
  children,
}: {
  className?: string;
  children: ReactNode;
}) {
  const darkTerminals = useClientConfigValue((config) =>
    clientSetting(config ?? {}, "darkTerminals"),
  );
  const { applied, resolved } = useLook();
  const darkened = resolved === "light" && darkTerminals;
  const theme = activeTheme(applied, resolved);
  const palette = darkened && theme ? `terminal-${theme}` : theme;
  return (
    <TerminalScopeView
      palette={palette ?? undefined}
      dark={darkened || resolved === "dark"}
      doubutsu={applied.doubutsu}
      className={className}
    >
      {children}
    </TerminalScopeView>
  );
}
