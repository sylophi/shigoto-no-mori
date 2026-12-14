import { lazy, Suspense, useEffect, useState } from "react";
import {
  releaseVersionOf,
  updatedFrom,
} from "@shigomori/contracts/releaseVersions";
import { readStored, writeStored } from "@/lib/localStorage";
import { toast } from "@/lib/toast";

const ChangelogDialog = lazy(() =>
  import("@/components/settings/ChangelogDialog").then((m) => ({
    default: m.ChangelogDialog,
  })),
);

// Per window: the desktop keeps it with its renderer storage, and a browser
// tab with the web client's, which a deploy updates.
const LAST_VERSION_KEY = "shigomori.lastVersion";

// Waits out the boot rush, so the news isn't lost among the first toasts.
const NEWS_DELAY_MS = 2_000;
const NEWS_TOAST_MS = 20_000;

const BUILD = releaseVersionOf(__APP_VERSION__);

// Read once per page, so every later ask agrees (StrictMode runs effects
// twice).
let upgrade: string | null | undefined;
function takeUpgrade(): string | null {
  upgrade ??= updatedFrom(readStored(LAST_VERSION_KEY), BUILD);
  return upgrade;
}

// Only once its news is out: a window closed before the toast keeps it for
// the next launch.
function recordBuild(): void {
  if (BUILD !== "") writeStored(LAST_VERSION_KEY, BUILD);
}

// Silent on a first run, on a dev build, and on a downgrade.
export function UpdateNews() {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (takeUpgrade() === null) {
      recordBuild();
      return;
    }
    const timer = setTimeout(() => {
      recordBuild();
      toast(`Updated to v${BUILD}`, {
        id: `updated:${BUILD}`,
        duration: NEWS_TOAST_MS,
        action: { label: "What's new", onClick: () => setOpen(true) },
      });
    }, NEWS_DELAY_MS);
    return () => clearTimeout(timer);
  }, []);

  const from = open ? takeUpgrade() : null;
  return from === null ? null : (
    <Suspense fallback={null}>
      <ChangelogDialog
        installed={__APP_VERSION__}
        staged={null}
        updatedFrom={from}
        onClose={() => setOpen(false)}
      />
    </Suspense>
  );
}
