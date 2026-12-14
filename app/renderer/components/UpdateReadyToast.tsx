import { lazy, Suspense, useEffect, useEffectEvent, useState } from "react";
import { RefreshCw } from "lucide-react";
import { useOnSettingsPages } from "@/components/settings/SettingsSidebarNav";
import { Button } from "@shigomori/ui/primitives/button.tsx";
import { WhatsNewLinkView } from "@shigomori/ui/views/WhatsNewLinkView.tsx";
import { useOutdatedDevices, useUpdateAll } from "@/hooks/system/useUpdater";
import { CONFIRM_QUICK_MS, useConfirmTwice } from "@/hooks/ui/useConfirmTwice";
import { toast } from "@/lib/toast";
import { useApi } from "@/lib/runtime/pageApi";

const ChangelogDialog = lazy(() =>
  import("@/components/settings/ChangelogDialog").then((m) => ({
    default: m.ChangelogDialog,
  })),
);

// Once per release, per window: closed by hand or seen while Settings was open.
const seen = new Set<string>();
// Lets onDismiss tell a close by hand from this component swapping or taking
// the toast down (sonner calls it for both). Each showing gets its own id, and
// the last one taken down is dismissed again every pass: sonner adds and
// removes toasts a beat late, so a showing and a dismissal under one id could
// undo each other.
let shown: { form: "offer" | "updating"; id: string } | null = null;
let gone: string | null = null;
let showings = 0;

// Shows as soon as any device finds a new release, before it downloads.
// It stays until closed, steps aside while its preview is open, and never
// shows on Settings.
export function UpdateReadyToast() {
  const localDeviceId = useApi().deviceId;
  const { latest, oldest, outdated } = useOutdatedDevices();
  const { update: updateAll, updating } = useUpdateAll(outdated);
  const { armed, trigger } = useConfirmTwice(CONFIRM_QUICK_MS);
  const [previewOpen, setPreviewOpen] = useState(false);
  const onSettings = useOnSettingsPages();

  const deviceIds = Object.keys(outdated);
  const behind = deviceIds.length > 0;
  const remote = deviceIds.some((deviceId) => deviceId !== localDeviceId);
  const release = latest ?? "";
  const title =
    latest === null ? "An update is available" : `v${latest} is available`;
  const updatingTitle =
    latest === null ? "Updating…" : `Updating to v${latest}…`;
  const label = deviceIds.length === 1 ? "Update" : "Update all";
  const buttonLabel = armed ? "Click again to confirm" : label;

  const update = () => {
    setPreviewOpen(false);
    updateAll();
  };
  const press = () => (remote ? trigger(update) : update());
  // The toast's button reads this render's closure, not the effect's.
  const pressFromToast = useEffectEvent(press);

  useEffect(() => {
    if (behind && onSettings) seen.add(release);
    const form =
      !behind || previewOpen || seen.has(release)
        ? null
        : updating
          ? "updating"
          : "offer";
    if (form !== (shown?.form ?? null)) {
      if (shown !== null) gone = shown.id;
      showings += 1;
      shown = form === null ? null : { form, id: `updater:${showings}` };
    }
    if (gone !== null) toast.dismiss(gone);
    if (shown === null) return;
    const { id } = shown;
    const onDismiss = () => {
      if (shown?.id === id) seen.add(release);
    };
    if (form === "updating") {
      toast.loading(updatingTitle, {
        id,
        testId: "updater:updating",
        duration: Number.POSITIVE_INFINITY,
        onDismiss,
      });
    } else {
      toast(title, {
        id,
        testId: "updater:ready",
        duration: Number.POSITIVE_INFINITY,
        description:
          latest === null ? undefined : (
            <WhatsNewLinkView onOpen={() => setPreviewOpen(true)} />
          ),
        onDismiss,
        action: {
          label: buttonLabel,
          onClick: (event) => {
            // The first click only arms, so the toast stays.
            event.preventDefault();
            pressFromToast();
          },
        },
      });
    }
  }, [
    behind,
    onSettings,
    previewOpen,
    updating,
    release,
    title,
    updatingTitle,
    latest,
    buttonLabel,
  ]);

  return previewOpen && latest !== null ? (
    <Suspense fallback={null}>
      <ChangelogDialog
        installed={oldest ?? ""}
        staged={{ version: latest }}
        restartButton={
          <Button
            size="sm"
            disabled={updating}
            aria-pressed={remote ? armed : undefined}
            onClick={press}
          >
            <RefreshCw />
            {buttonLabel}
          </Button>
        }
        onClose={() => setPreviewOpen(false)}
      />
    </Suspense>
  ) : null;
}
