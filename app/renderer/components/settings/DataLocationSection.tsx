import { CONFIRM_QUICK_MS, useConfirmTwice } from "@/hooks/ui/useConfirmTwice";
import { useState } from "react";
import { FolderPickerModal } from "@/components/shared/FolderPickerModal";
import { useHostScope } from "@/hooks/remote/useHostScope";
import { useScopedDeviceLabel } from "@/hooks/remote/useHostScope";
import { useRuntimeInfo } from "@/hooks/system/useRuntimeInfo";
import { getBrowseParentPath } from "@shigomori/contracts/projectPaths";
import { notifyError, toast } from "@/lib/toast";
import { DataLocationSectionView } from "@shigomori/ui/views/settings/DataLocationSectionView.tsx";
import { revealInFolder } from "@/lib/openExternal";
import { useApi } from "@/lib/runtime/pageApi";

export function DataLocationSection() {
  const page = useApi();
  const { api, remote } = useHostScope();
  const deviceLabel = useScopedDeviceLabel();
  const there = remote ? ` on ${deviceLabel}` : "";
  const { data: runtime } = useRuntimeInfo();
  const root = runtime?.dataDir ?? null;
  const home = runtime?.homedir ?? null;
  const [moving, setMoving] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  // Until the session after a peer's move re-reads the path, the cached one is
  // the folder that's gone. Derived against `root`, so it clears itself.
  const [movedFrom, setMovedFrom] = useState<string | null>(null);
  const restarting = movedFrom !== null && movedFrom === root;
  const busy = moving || restarting;

  // A session whose data dir came from SHIGOMORI_DATA_DIR refuses the move.
  const movable = runtime !== undefined && runtime.dataDirSource !== "env";

  const moveTo = async (parent?: string) => {
    setMoving(true);
    try {
      await api.run(api.runtime.moveDataDir({ parentDir: parent }));
      if (remote) {
        toast.success(`Data folder moved. The app${there} is restarting.`);
        setMovedFrom(root);
        setMoving(false);
        return;
      }
      // The main process relaunches only after this call, which can't fire
      // before the moveDataDir reply was delivered. Not awaited, since the app
      // quits under it.
      void page.run(page.window.relaunch());
    } catch (err) {
      notifyError("Couldn't move data folder", err);
      setMoving(false);
    }
  };

  // Two clicks, since the app restarts on the spot.
  const reset = useConfirmTwice(CONFIRM_QUICK_MS);
  const handleReset = () => reset.trigger(() => void moveTo());

  return (
    <DataLocationSectionView
      remote={remote}
      deviceLabel={deviceLabel}
      root={root}
      home={home}
      moving={moving}
      busy={busy}
      movable={movable}
      atDefault={runtime?.atDefaultDataDir ?? true}
      resetArmed={reset.armed}
      onReveal={() => {
        if (root) revealInFolder(page, root, "Couldn't reveal folder");
      }}
      onPickParent={() => setPickerOpen(true)}
      onReset={handleReset}
      picker={
        pickerOpen &&
        runtime && (
          <FolderPickerModal
            initialPath={getBrowseParentPath(runtime.dataDir) ?? undefined}
            title="Move the data folder"
            confirmLabel="Move here"
            hint={`Choose its new parent folder. It will be named ${runtime.canonicalDataDirName} there, and the app${there} restarts right after the move.`}
            onPick={(parent) => {
              setPickerOpen(false);
              void moveTo(parent);
            }}
            onClose={() => setPickerOpen(false)}
          />
        )
      }
    />
  );
}
