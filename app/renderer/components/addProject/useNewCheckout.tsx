import { useEffect, useRef, useState } from "react";
import { defaultCloneParent } from "@shared/cloneDestination";
import { ensureTrailingSep } from "@shigomori/contracts/projectPaths";
import { shownPath } from "@shigomori/ui/lib/devicePaths.ts";
import type { Project } from "@shigomori/contracts/schemas";
import { FolderPickerModal } from "@/components/shared/FolderPickerModal";
import { useProjects } from "@/hooks/projects/useProjects";
import { useHostScope } from "@/hooks/remote/useHostScope";
import { useRemoteDeviceLabel } from "@/hooks/remote/useDevices";
import { useRuntimeInfo } from "@/hooks/system/useRuntimeInfo";
import { toast } from "@/lib/toast";
import { useOffersTerrier } from "@/hooks/terrier/useOffersTerrier";
import { useOpenAddedProject } from "./useOpenAddedProject";

export function useNewCheckout({
  folder,
  pickerTitle,
  addToTerrier,
  onClose,
}: {
  folder: string;
  pickerTitle: string;
  addToTerrier: boolean;
  onClose: () => void;
}) {
  const scope = useHostScope();
  const { data: projects = [] } = useProjects();
  const { data: runtime } = useRuntimeInfo();
  const home = runtime?.homedir ?? null;
  const openAdded = useOpenAddedProject();
  // Null follows the device's own layout.
  const [pickedParent, setPickedParent] = useState<string | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  // Focus goes back to the input after the picker, so the pick and the
  // submit are two keys with no click between them.
  const inputRef = useRef<HTMLInputElement>(null);
  const closePicker = () => {
    setPickerOpen(false);
    inputRef.current?.focus();
  };
  const terrier = useOffersTerrier() && addToTerrier;
  // The hook's own fallback covers a peer that leaves the registry midway,
  // so the wording never slides back to this device's.
  const peerLabel = useRemoteDeviceLabel(scope.deviceId);
  const onDevice = scope.remote ? ` on ${peerLabel}` : "";
  // A clone or a publish can outlive its view (a peer leaving midway takes
  // its tab with it).
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const parent = pickedParent ?? defaultCloneParent(projects, home);
  // A picked parent comes back absolute, as the device resolved it.
  const dest = shownPath(`${parent}${folder}`, home);

  const finish = (project: Project, made: string) => {
    if (!mounted.current) {
      toast.success(`${made} ${project.name}${onDevice}`);
      return;
    }
    onClose();
    void openAdded(project.id);
  };

  const picker = pickerOpen && (
    <FolderPickerModal
      initialPath={parent}
      title={pickerTitle}
      hint={`${folder || "The repository"} becomes a new folder inside the one you pick.`}
      onPick={(picked) => {
        setPickedParent(ensureTrailingSep(picked));
        closePicker();
      }}
      onClose={closePicker}
    />
  );

  return {
    parent,
    dest,
    inputRef,
    terrier,
    onDevice,
    finish,
    openPicker: () => setPickerOpen(true),
    picker,
  };
}
