import { useState } from "react";
import type { ShellSyntax } from "@shigomori/contracts/schemas";
import { useClientConfig } from "@/hooks/config/useClientConfig";
import { useHostScope } from "@/hooks/remote/useHostScope";
import { attachTerminal } from "@/lib/terminalFeed";
import { inputPieces } from "@/lib/terminalInput";
import { useApi } from "@/lib/runtime/pageApi";
import {
  TerminalView,
  type TerminalFeed,
} from "@shigomori/ui/views/terminal/TerminalView.tsx";
import { useOutside } from "@shigomori/ui/outside.tsx";

export function Terminal({
  terminalId,
  syntax,
}: {
  terminalId: string;
  syntax: ShellSyntax;
}) {
  const { api, remote } = useHostScope();
  const page = useApi();
  const { openUrl } = useOutside();
  const [ended, setEnded] = useState(false);
  const { data: clientConfig } = useClientConfig();
  // Kept stable while the device and terminal are (React Compiler), so the view
  // attaches once.
  const feed: TerminalFeed = (screen) =>
    attachTerminal(api, terminalId, screen, () => setEnded(true));
  return (
    <TerminalView
      feed={feed}
      syntax={syntax}
      live={!ended}
      fontSize={clientConfig?.terminalFontSize}
      // Input for a shell on its way out isn't worth sending: its end shows.
      onInput={(data) => {
        for (const piece of inputPieces(data)) {
          void api
            .run(api.terminals.write({ terminalId, data: piece }))
            .catch(() => {});
        }
      }}
      onFit={(cols, rows) =>
        void api
          .run(api.terminals.resize({ terminalId, cols, rows }))
          .catch(() => {})
      }
      onLink={openUrl}
      // A dropped file is on this machine, so a peer's shell couldn't open its
      // path.
      pathOfFile={remote ? undefined : page.pathOfFile}
    />
  );
}
