import type { ReactNode } from "react";
import { Download, Trash2 } from "lucide-react";
import { Button } from "../../primitives/button.tsx";
import { SectionIntro } from "../../primitives/section-heading.tsx";
import { StatusDot } from "../../primitives/status-dot.tsx";
import { shownPath } from "../../lib/devicePaths.ts";
import { shellName } from "@shigomori/contracts/shellName";
import type {
  CliStatus,
  ShellIntegrationStatus,
} from "@shigomori/contracts/modules/cli";

const CLI_ABOUT =
  "The Shigoto no Mori CLI lets you (or a coding agent) create, list, merge, and delete this app's worktrees from any shell.";

// A peer refuses the status read without the command grant, and the section
// then renders nothing rather than toasting a permission state.
export function CliSectionView({
  status,
  home,
  busy,
  onInstall,
  onUninstall,
  shell,
}: {
  status: CliStatus;
  home: string | null;
  busy: boolean;
  onInstall: (force: boolean) => void;
  onUninstall: () => void;
  shell: ReactNode;
}) {
  const { name, state, onPath, foreignPaths } = status;
  const commands = (
    <>
      <span className="font-mono">{name}</span> and{" "}
      <span className="font-mono">{status.aliasName}</span>
    </>
  );
  const binDir = (
    <span className="font-mono">{shownPath(status.binDir, home)}</span>
  );
  const pathLine = `export PATH="${home && status.binDir.startsWith(home) ? `$HOME${status.binDir.slice(home.length)}` : status.binDir}:$PATH"`;

  return (
    <section className="space-y-3">
      <SectionIntro title="Command line tool">
        {CLI_ABOUT}{" "}
        {status.placement === "launcher" ? (
          <>
            Installing puts the {commands} commands in {binDir} and adds it to
            your PATH.
          </>
        ) : (
          <>
            Installing links the {commands} commands into {binDir}.
          </>
        )}
      </SectionIntro>

      {state === "installed" && (
        <div className="flex flex-wrap items-center gap-3">
          <StatusDot tone="emerald" label="Installed" />
          <span className="font-mono text-sm text-muted-foreground select-text">
            {shownPath(status.commandPath, home)}
          </span>
          <Button
            variant="outline"
            size="sm"
            disabled={busy}
            onClick={onUninstall}
          >
            <Trash2 />
            Uninstall
          </Button>
        </div>
      )}

      {state === "stale" && (
        <div className="flex flex-wrap items-center gap-3">
          <StatusDot
            tone="amber"
            label="Installed, but pointing at another copy of the app"
          />
          <Button
            variant="outline"
            size="sm"
            disabled={busy}
            onClick={() => onInstall(false)}
          >
            Repair link
          </Button>
        </div>
      )}

      {state === "missing" && (
        <Button
          variant="outline"
          size="sm"
          disabled={busy}
          onClick={() => onInstall(false)}
        >
          <Download />
          Install the CLI
        </Button>
      )}

      {state === "foreign" && (
        <div className="space-y-2">
          <p className="text-xs text-muted-foreground">
            {foreignPaths.map((path, i) => (
              <span key={path}>
                {i > 0 && " and "}
                <span className="font-mono">{shownPath(path, home)}</span>
              </span>
            ))}{" "}
            {foreignPaths.length > 1
              ? "already exist and don't point at this app. Installing replaces both."
              : "already exists and doesn't point at this app. Installing replaces it."}
          </p>
          <Button
            variant="outline"
            size="sm"
            disabled={busy}
            onClick={() => onInstall(true)}
          >
            <Download />
            Replace and install
          </Button>
        </div>
      )}

      {state !== "missing" && state !== "foreign" && !onPath && (
        <p className="text-xs text-muted-foreground">
          <span className="text-amber-500">
            That directory isn't on your PATH yet.
          </span>{" "}
          Add this to your shell profile:{" "}
          <span className="font-mono select-text">{pathLine}</span>
        </p>
      )}

      {/* The hook's `command -v` guard never fires while the bin dir is off
          PATH, so Enable would install something inert. */}
      {state === "installed" && onPath && shell}
    </section>
  );
}

export function ShellIntegrationView({
  name,
  status,
  home,
  busy,
  onEnable,
  onRemove,
  changed,
}: {
  name: string;
  status: ShellIntegrationStatus;
  home: string | null;
  busy: boolean;
  onEnable: () => void;
  onRemove: () => void;
  changed: boolean;
}) {
  const interactive = status.shells.find(
    (s) => s.shell === status.interactiveShell,
  );
  const enabledAnywhere = status.shells.some((s) => s.state === "installed");

  return (
    <div className="space-y-2 border-t border-border pt-3">
      <p className="text-xs text-muted-foreground">
        Shell integration makes <span className="font-mono">{name} cd</span> and{" "}
        <span className="font-mono">{name} new</span> move your shell into the
        worktree directly instead of opening a nested subshell. Enabling adds a
        removable block to your shell&apos;s config file.
      </p>

      {status.interactiveShell === null ? (
        <p className="text-xs text-muted-foreground">
          Your login shell isn&apos;t one integration supports (
          {status.shells.map((s) => shellName(s.shell)).join(", ")}). Run{" "}
          <span className="font-mono select-text">{name} shell install</span>{" "}
          from the shell you use.
        </p>
      ) : interactive?.state === "installed" ? (
        <div className="flex flex-wrap items-center gap-3">
          <StatusDot
            tone="emerald"
            label={`Enabled for ${shellName(interactive.shell)}`}
          />
          <span className="font-mono text-sm text-muted-foreground select-text">
            {shownPath(interactive.path, home)}
          </span>
          <Button
            variant="outline"
            size="sm"
            disabled={busy}
            onClick={onRemove}
          >
            <Trash2 />
            Remove
          </Button>
        </div>
      ) : interactive?.state === "modified" ? (
        <p className="text-xs text-muted-foreground">
          <span className="text-amber-500">
            The integration block in{" "}
            <span className="font-mono">
              {shownPath(interactive.path, home)}
            </span>{" "}
            was edited,
          </span>{" "}
          so it won&apos;t be touched from here. Restore or remove it, then
          enable again.
        </p>
      ) : (
        <div className="flex flex-wrap items-center gap-3">
          <Button
            variant="outline"
            size="sm"
            disabled={busy}
            onClick={onEnable}
          >
            <Download />
            Enable for {shellName(status.interactiveShell)}
          </Button>
          {enabledAnywhere && (
            <span className="text-xs text-muted-foreground">
              Enabled for another shell.
            </span>
          )}
        </div>
      )}

      {changed && (
        <p className="text-xs text-muted-foreground">
          Terminals already open keep the previous behavior until restarted.
        </p>
      )}
    </div>
  );
}
