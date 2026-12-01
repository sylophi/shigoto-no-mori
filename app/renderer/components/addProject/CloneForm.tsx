import { useEffect, useState } from "react";
import { GitBranch } from "lucide-react";
import { cloneFolderName, stripUrlCredentials } from "@shared/cloneUrl";
import {
  cloneUrlOf,
  isCloneableRemote,
  isGithubShorthand,
  normalizeRemoteUrl,
} from "@shigomori/contracts/predicates/remoteUrl";
import { useGithubCliReadiness } from "@/hooks/githubCli/useGithubCliReadiness";
import { useGithubRepos } from "@/hooks/githubCli/useGithubRepos";
import { useCloneProgress } from "@/hooks/projects/useCloneProgress";
import { useCloneProject } from "@/hooks/projects/useProjects";
import { useHostScope } from "@/hooks/remote/useHostScope";
import { rankByScore } from "@shigomori/ui/lib/fuzzyMatch.ts";
import { CloneFormView } from "@shigomori/ui/views/addProject/CloneFormView.tsx";
import { ProgressPanelView } from "@shigomori/ui/views/addProject/DialogPartsView.tsx";
import { cloneProgressBar } from "@shigomori/ui/views/addProject/cloneProgress.ts";
import { useNewCheckout } from "./useNewCheckout";

// react-doctor-disable-next-line react-doctor/no-giant-component -- one form and its progress stage, with the parts that stand alone in DialogParts and useNewCheckout
export function CloneForm({
  url,
  setUrl,
  addToTerrier,
  setWorking,
  onClose,
}: {
  url: string;
  setUrl: (value: string) => void;
  addToTerrier: boolean;
  setWorking: (working: boolean) => void;
  onClose: () => void;
}) {
  const scope = useHostScope();
  const cloneProject = useCloneProject();
  const [cloning, setCloning] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  // Undone on unmount too, or a view gone midway would leave the dialog held.
  useEffect(() => {
    if (!cloning) return;
    setWorking(true);
    return () => setWorking(false);
  }, [cloning, setWorking]);
  const { data: readiness } = useGithubCliReadiness();
  const { data: repos = [] } = useGithubRepos(readiness?.unavailable === null);
  const typed = url.trim();
  const matches = isCloneableRemote(typed)
    ? []
    : rankByScore(typed, repos, (repo) => repo);
  // Leads unless the list holds it, so ↩ clones what was typed and not a
  // longer name that matched it.
  const typedRow =
    isGithubShorthand(typed) &&
    !repos.some((repo) => repo.toLowerCase() === typed.toLowerCase());
  const rows = typedRow ? [typed, ...matches] : matches;
  const [highlighted, setHighlighted] = useState("");
  const source = rows.find((row) => row === highlighted) ?? url;
  const name = cloneFolderName(source);
  const checkout = useNewCheckout({
    folder: name ?? "",
    pickerTitle: "Clone into",
    addToTerrier,
    onClose,
  });
  const repo = normalizeRemoteUrl(cloneUrlOf(source)) ?? source.trim();
  const progress = useCloneProgress(cloning ? checkout.parent : null, name);

  const cloneAndOpen = async () => {
    if (name === null) return;
    setCloning(true);
    // No try here: React Compiler bails on the early return one would need.
    const project = await cloneProject
      .mutateAsync({
        // A peer clones with its own credentials, so pasted ones stay here.
        url: scope.remote ? stripUrlCredentials(source) : source.trim(),
        parentDir: checkout.parent,
        name,
        terrier: checkout.terrier,
      })
      .catch(() => null);
    if (project === null) {
      setCloning(false);
      setCancelling(false);
      return;
    }
    checkout.finish(project, "Cloned");
  };

  if (cloning) {
    return (
      <ProgressPanelView
        icon={
          <GitBranch className="size-4 shrink-0 text-muted-foreground/80" />
        }
        title={repo}
        status={`Cloning${checkout.onDevice}…`}
        dest={checkout.dest}
        progress={progress ? cloneProgressBar(progress) : undefined}
        cancelling={cancelling}
        onCancel={() => {
          setCancelling(true);
          cloneProject.cancel();
        }}
      />
    );
  }

  return (
    <CloneFormView
      url={url}
      onUrl={setUrl}
      inputRef={checkout.inputRef}
      highlighted={highlighted}
      onHighlight={setHighlighted}
      rows={rows}
      typedRow={typedRow}
      repo={repo}
      canClone={name !== null}
      onClone={() => void cloneAndOpen()}
      dest={checkout.dest}
      onChangeParent={checkout.openPicker}
      picker={checkout.picker}
    />
  );
}
