import type { FallbackProps } from "react-error-boundary";
import { type ToastClassnames, Toaster } from "sonner";
import { ErrorFallbackView } from "@shigomori/ui/views/ErrorFallbackView.tsx";
import { VillageToaster } from "@/components/villagers/toasts";
import { usePhoneLayout } from "@/hooks/ui/useViewport";
import { useSidebarSide } from "@/lib/themeRoot";
import { useApi } from "@/lib/runtime/pageApi";

export function AppErrorFallback({ error }: FallbackProps) {
  const api = useApi();
  const err = error instanceof Error ? error : new Error(String(error));
  return (
    <ErrorFallbackView
      error={err}
      scope="app"
      action={{
        label: api.isElectron ? "Reload window" : "Reload page",
        onClick: () => window.location.reload(),
      }}
    />
  );
}

export function AppToaster() {
  // The tab bar owns a phone's bottom edge, so toasts drop in from the top.
  const phone = usePhoneLayout();
  const corner = useSidebarSide() === "left" ? "right" : "left";
  return (
    <>
      <Toaster
        position={phone ? "top-center" : `bottom-${corner}`}
        offset={
          phone
            ? { top: "calc(env(safe-area-inset-top) + 12px)" }
            : { bottom: 16, [corner]: 16 }
        }
        closeButton
        toastOptions={{ classNames: TOAST_CLASSES }}
      />
      {/* Only a desktop window has Village life. */}
      {!phone && <VillageToaster classNames={TOAST_CLASSES} corner={corner} />}
    </>
  );
}

const TOAST_CLASSES: ToastClassnames = {
  toast:
    "data-[styled=true]:!bg-popover data-[styled=true]:!text-popover-foreground data-[styled=true]:!border data-[styled=true]:!border-border",
  // So a long line truncates rather than pushing what follows off the card.
  content: "min-w-0",
  title: "!select-text",
  description: "!text-muted-foreground !select-text !whitespace-pre-line",
  error: "!text-destructive",
  closeButton:
    "!left-auto !right-0 ![transform:translate(35%,-35%)] !bg-popover !text-muted-foreground !border-border hover:!bg-accent hover:!text-foreground",
};
