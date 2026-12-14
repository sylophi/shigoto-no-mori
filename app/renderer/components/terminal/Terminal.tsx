import { useState } from "react";
import { isUnknownTerminalError } from "@shigomori/contracts/errors";
import { terminalsContract } from "@shigomori/contracts/modules/terminals";
import type { ShellSyntax } from "@shigomori/contracts/schemas";
import { useClientConfigValue } from "@/hooks/config/useClientConfig";
import { useHostScope } from "@/hooks/remote/useHostScope";
import { followScreen } from "@/lib/screenFeed";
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
  active = true,
}: {
  terminalId: string;
  syntax: ShellSyntax;
  active?: boolean;
}) {
  const { api, remote } = useHostScope();
  const page = useApi();
  const { openUrl } = useOutside();
  const [ended, setEnded] = useState(false);
  const fontSize = useClientConfigValue((c) => c?.terminalFontSize);
  // Kept stable while the device and terminal are (React Compiler), so the view
  // attaches once.
  const feed: TerminalFeed = (screen) =>
    followScreen(
      api,
      (after) =>
        api.view(
          terminalsContract,
          "attach",
          after?.incarnation === undefined
            ? { terminalId }
            : {
                terminalId,
                after: { incarnation: after.incarnation, seq: after.seq },
              },
        ),
      screen,
      () => setEnded(true),
      isUnknownTerminalError,
    );
  return (
    <TerminalView
      feed={feed}
      syntax={syntax}
      live={!ended}
      active={active}
      fontSize={fontSize}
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
