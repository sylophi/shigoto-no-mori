import type { RendererApi } from "@/lib/runtime/pageApi";
import { notifyError } from "@/lib/toast";

// Through the scheme-validated shell IPC: renderer windows never navigate.
export function openExternalUrl(
  api: Pick<RendererApi, "shell" | "run">,
  url: string,
  errorTitle = "Couldn't open link",
): void {
  api
    .run(api.shell.openExternal({ url }))
    .catch((err) => notifyError(errorTitle, err));
}

export function revealInFolder(
  api: Pick<RendererApi, "shell" | "run">,
  path: string,
  errorTitle: string,
): void {
  api
    .run(api.shell.showItemInFolder({ path }))
    .catch((err: unknown) => notifyError(errorTitle, err));
}
