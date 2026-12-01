import { useState } from "react";
import {
  PathPickerView,
  type PathListing,
  type PathPickerProps,
  type PickerEntry,
} from "@shigomori/ui/views/shared/PathPickerView.tsx";
import { ModalShell } from "@shigomori/ui/primitives/modal-shell.tsx";
import { useRuntimeInfo } from "@/hooks/system/useRuntimeInfo";

// Root-relative because the listing may be a union across checkouts or devices.
export function usePathSteps<E extends PickerEntry>() {
  const [parents, setParents] = useState<readonly E[]>([]);
  return {
    parents,
    setParents,
    relative: parents.map((parent) => parent.name).join("/"),
  };
}

export function PathPickerModal<E extends PickerEntry>({
  steps,
  listing,
  ...props
}: PathPickerProps<E> & {
  steps: ReturnType<typeof usePathSteps<E>>;
  listing: PathListing<E>;
}) {
  const { data: runtime } = useRuntimeInfo();
  return (
    <ModalShell label="Browse folders" onClose={props.onClose}>
      <PathPickerView
        {...props}
        home={runtime?.homedir ?? null}
        parents={steps.parents}
        onParentsChange={steps.setParents}
        listing={listing}
      />
    </ModalShell>
  );
}
