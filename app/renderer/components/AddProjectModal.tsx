import { useEffect, useRef, useState } from "react";
import { repoNameFromUrl } from "@shared/cloneUrl";
import { useAccountStatus } from "@/hooks/account/useAccount";
import {
  DeviceTabPanel,
  useDeviceTabs,
  usePickedDevice,
} from "@/components/shared/DeviceTabs";
import { DeviceTabBarView } from "@shigomori/ui/views/shared/DeviceTabBarView.tsx";
import { ModalShell } from "@shigomori/ui/primitives/modal-shell.tsx";
import { DeviceScope } from "@/hooks/remote/useHostScope";
import { useOverlays } from "@/hooks/ui/useOverlays";
import { AddExistingForm } from "./addProject/AddExistingForm";
import { CloneForm } from "./addProject/CloneForm";
import { CreateForm } from "./addProject/CreateForm";
import { TerrierOptIn } from "./addProject/TerrierOptIn";
import {
  type AddProjectMode,
  AddProjectHeaderView,
  AddProjectNoDeviceView,
} from "@shigomori/ui/views/AddProjectModalView.tsx";
import { navContract } from "@shigomori/contracts/modules/nav";
import { useApi } from "@/lib/runtime/pageApi";

export function AddProjectModal() {
  const api = useApi();
  const { addProjectOpen, openAddProject } = useOverlays();

  useEffect(
    () =>
      api.listen(api.pushes(navContract, "addProject"), () => openAddProject()),
    [openAddProject, api],
  );

  if (!addProjectOpen) return null;
  return <AddProjectDialog />;
}

function AddProjectDialog() {
  const localDeviceId = useApi().deviceId;
  const { setAddProjectOpen } = useOverlays();
  const onClose = () => setAddProjectOpen(false);
  const [mode, setMode] = useState<AddProjectMode>("existing");
  // Held above the per-device views, so what was typed survives a change of
  // device.
  const [query, setQuery] = useState("~/");
  const [url, setUrl] = useState("");
  const [name, setName] = useState("");
  const setPathOrUrl = (value: string) => {
    const pasted = value.replace(/^~\//, "");
    if (repoNameFromUrl(pasted) === null) {
      setQuery(value);
      return;
    }
    setUrl(pasted);
    setMode("clone");
  };
  // Held here for the same reason.
  const [addToTerrier, setAddToTerrier] = useState(true);
  const tabs = useDeviceTabs();
  const { data: status } = useAccountStatus();
  const [picked, pick] = usePickedDevice(tabs, localDeviceId);

  // Escape is the shell's to hear. The view sets this while it has a stage
  // to back out of, otherwise the key closes the dialog.
  const escapeRef = useRef<(() => void) | null>(null);
  const [working, setWorking] = useState(false);

  return (
    <ModalShell
      label="Add project"
      onClose={onClose}
      onEscape={() => (escapeRef.current ?? onClose)()}
      dismissable={!working}
    >
      <AddProjectHeaderView
        mode={mode}
        onMode={setMode}
        working={working}
        tabs={
          tabs.length > 1 &&
          picked && (
            <DeviceTabBarView
              tabs={tabs}
              selectedId={picked.deviceId}
              onSelect={pick}
              // phone:px-3 as well: the bar's own phone:px-4 outlives a bare
              // px-3.
              className="px-3 phone:px-3"
            />
          )
        }
        terrierOptIn={
          picked &&
          picked.block !== "no-grant" && (
            // Scoped as DeviceTabPanel scopes the form, so the box shows
            // exactly when the form would add to terrier.
            <DeviceScope
              key={picked.deviceId}
              deviceId={picked.deviceId}
              absent={picked.block === "offline" ? null : undefined}
            >
              <TerrierOptIn
                checked={addToTerrier}
                onCheckedChange={setAddToTerrier}
              />
            </DeviceScope>
          )
        }
      />
      {picked ? (
        <DeviceTabPanel tab={picked} subject="its folder listing">
          {mode === "existing" && (
            <AddExistingForm
              query={query}
              setQuery={setPathOrUrl}
              addToTerrier={addToTerrier}
              setWorking={setWorking}
              onClose={onClose}
              escapeRef={escapeRef}
            />
          )}
          {mode === "clone" && (
            <CloneForm
              url={url}
              setUrl={setUrl}
              addToTerrier={addToTerrier}
              setWorking={setWorking}
              onClose={onClose}
            />
          )}
          {mode === "create" && (
            <CreateForm
              name={name}
              setName={setName}
              addToTerrier={addToTerrier}
              setWorking={setWorking}
              onClose={onClose}
            />
          )}
        </DeviceTabPanel>
      ) : (
        <AddProjectNoDeviceView signedIn={status?.signedIn === true} />
      )}
    </ModalShell>
  );
}
