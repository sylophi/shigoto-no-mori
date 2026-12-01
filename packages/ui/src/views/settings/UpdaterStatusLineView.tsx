import { InlineError } from "../../primitives/inline-error.tsx";
import { isUpdating, type UpdaterState } from "@shigomori/contracts/schemas";

// A Record, so a new state kind has to be given a line here.
const STATUS_TEXT: Record<
  Exclude<UpdaterState["kind"], "error">,
  string | null
> = {
  unsupported:
    "Updates aren't automatic in this build. Download new releases from GitHub.",
  idle: "You're up to date.",
  downloading: "Downloading update…",
  checking: null,
  ready: null,
};

export function UpdaterStatusLineView({
  state,
}: {
  state: UpdaterState | null;
}) {
  if (!state) return null;
  if (state.kind === "error") {
    return (
      <span className="flex min-w-0 gap-1 text-xs text-destructive">
        <span className="shrink-0">Update check failed:</span>
        <InlineError message={state.message} title="Update check failed" />
      </span>
    );
  }
  const base =
    state.kind === "downloading" && state.version !== undefined
      ? `Downloading v${state.version}…`
      : STATUS_TEXT[state.kind];
  const text =
    isUpdating(state) && state.kind !== "ready"
      ? `${base ?? STATUS_TEXT.downloading} It restarts once it's ready.`
      : base;
  if (text === null) return null;
  return <span className="text-xs text-muted-foreground">{text}</span>;
}
