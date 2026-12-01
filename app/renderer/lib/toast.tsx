import { toast } from "sonner";
import { InlineError } from "@shigomori/ui/primitives/inline-error.tsx";

function describe(err: unknown): string | undefined {
  if (err instanceof Error) return err.message;
  if (typeof err === "string") return err;
  return undefined;
}

// A fan-out of queries failing with the same root cause collapses into
// one toast.
export function notifyError(message: string, err?: unknown): void {
  const description = describe(err);
  toast.error(message, {
    id: `error:${message}:${description ?? ""}`,
    // A git or hook failure can be pages of stderr, which the Details dialog
    // holds instead.
    description: description && (
      <InlineError message={description} title={message} multiline />
    ),
  });
}

export const UNDO_TOAST_MS = 12_000;

export { toast };
