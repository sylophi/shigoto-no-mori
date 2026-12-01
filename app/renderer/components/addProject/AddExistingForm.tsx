import { throughCancel } from "@/lib/queryClientOptions";
import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type RefObject,
} from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  ensureTrailingSep,
  hasTrailingSlash,
  isAnchoredPath,
  normalizeForSubmit,
} from "@shigomori/contracts/projectPaths";
import { useAddProject, useProjects } from "@/hooks/projects/useProjects";
import { fsIsGitRepoQueryOptions } from "@/hooks/fs/useFsIsGitRepo";
import { useHostScope } from "@/hooks/remote/useHostScope";
import { notifyError } from "@/lib/toast";
import { useRuntimeInfo } from "@/hooks/system/useRuntimeInfo";
import { ScanningPanelView } from "@shigomori/ui/views/addProject/ScanningPanelView.tsx";
import { ResultsPanelView } from "@shigomori/ui/views/addProject/ResultsPanelView.tsx";
import { useOffersTerrier } from "@/hooks/terrier/useOffersTerrier";
import { useBrowseState } from "./useBrowseState";
import { useBinding } from "@/hooks/ui/useKeymap";
import { useOpenAddedProject } from "./useOpenAddedProject";
import { withToggled } from "@shigomori/ui/lib/toggleSet.ts";
import { AddExistingFormView } from "@shigomori/ui/views/addProject/AddExistingFormView.tsx";
import { isBrowseRow } from "@shigomori/ui/views/shared/BrowseListPartsView.tsx";
import { useApi } from "@/lib/runtime/pageApi";

interface AddExistingFormProps {
  query: string;
  setQuery: (value: string) => void;
  addToTerrier: boolean;
  setWorking: (working: boolean) => void;
  onClose: () => void;
  escapeRef: RefObject<(() => void) | null>;
}

type AddExistingStage = "browse" | "scanning" | "results";

// react-doctor-disable-next-line react-doctor/no-giant-component -- browse logic already extracted to useBrowseState; remaining scan flow + keyboard handlers are tightly coupled
// react-doctor-disable-next-line react-doctor/prefer-useReducer -- fields split between browse and scan flows; transitions are linear and local, useReducer would add boilerplate without removing branching
export function AddExistingForm({
  query,
  setQuery,
  addToTerrier,
  setWorking,
  onClose,
  escapeRef,
}: AddExistingFormProps) {
  const page = useApi();
  const [highlighted, setHighlighted] = useState<string>("");
  const addProject = useAddProject();
  const confirmKeys = useBinding("confirm");
  const queryClient = useQueryClient();
  const scope = useHostScope();
  const { data: existingProjects = [] } = useProjects();
  const { data: runtime } = useRuntimeInfo();
  const home = runtime?.homedir ?? null;
  const registeredPaths = new Set(existingProjects.map((p) => p.path));
  const inputRef = useRef<HTMLInputElement>(null);
  const terrier = useOffersTerrier() && addToTerrier;

  const [stage, setStage] = useState<AddExistingStage>("browse");
  const [scanRoot, setScanRoot] = useState<string>("");
  const [scanResults, setScanResults] = useState<string[]>([]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [bulkAdding, setBulkAdding] = useState(false);
  // Guard against a cancelled scan resolving after returning to browse.
  const scanRun = useRef(0);

  const browse = useBrowseState({
    query,
    setQuery,
    setHighlighted,
    enabled: stage === "browse",
  });
  const {
    browseDir,
    leafFilter,
    listing,
    error,
    filtered,
    submitTarget,
    targetIsGitRepo,
    targetSettled,
    browseUp,
  } = browse;
  // Exclude unanchored roots like Windows drive lists.
  const scannable =
    hasTrailingSlash(browseDir) && browse.paths.isFolder(browseDir);
  // Use the resolved path because registeredPaths are never tildified.
  const listedDir = listing ? ensureTrailingSep(listing.path) : null;

  const openAdded = useOpenAddedProject();

  const addAndOpen = async (path: string) => {
    if (addProject.isPending) return;
    try {
      const project = await addProject.mutateAsync({ path, terrier });
      onClose();
      void openAdded(project.id);
    } catch {
      // Surfaced via toast by useAddProject.
    }
  };

  const submit = async (raw?: string) => {
    const target = normalizeForSubmit(raw ?? query);
    if (target.length > 0) await addAndOpen(target);
  };

  const pickViaDialog = async () => {
    let picked: string | null;
    try {
      picked = await page.run(page.dialog.pickFolder());
    } catch (err) {
      notifyError("Couldn't open the folder picker", err);
      return;
    }
    if (picked) await addAndOpen(picked);
  };

  const scanCurrentDir = async () => {
    if (!scannable) return;
    setScanRoot(browseDir);
    setStage("scanning");
    scanRun.current += 1;
    const run = scanRun.current;
    // Avoid try/catch here because React Compiler bails on early returns inside
    // it.
    const results = await scope.api
      .run(scope.api.fs.scanForGitRepos({ path: browseDir }))
      .catch((err: unknown) => {
        if (scanRun.current === run) {
          notifyError("Couldn't scan for git repos", err);
        }
        return null;
      });
    if (scanRun.current !== run) return;
    if (results === null) {
      setStage("browse");
      return;
    }
    const newOnly = results.filter((p) => !registeredPaths.has(p));
    setScanResults(newOnly);
    setSelected(new Set(newOnly));
    setHighlighted("");
    setStage("results");
  };

  const exitScan = () => {
    scanRun.current += 1;
    setStage("browse");
    setScanResults([]);
    setSelected(new Set());
    setHighlighted("");
  };

  const backsOut = stage === "scanning" || stage === "results";
  useEffect(() => {
    escapeRef.current = backsOut ? exitScan : null;
    return () => {
      escapeRef.current = null;
    };
  });

  const adding = bulkAdding || addProject.isPending;
  useEffect(() => {
    if (!adding) return;
    setWorking(true);
    return () => setWorking(false);
  }, [adding, setWorking]);

  const toggleSelected = (path: string) => {
    setSelected(withToggled(path));
  };

  const bulkAdd = async () => {
    const toAdd = [...selected];
    if (toAdd.length === 0 || bulkAdding) return;
    setBulkAdding(true);
    let firstAddedId: string | null = null;
    for (const path of toAdd) {
      try {
        // react-doctor-disable-next-line react-doctor/async-await-in-loop -- sequential to avoid races on the registry write
        const project = await addProject.mutateAsync({ path, terrier }); // oxlint-disable-line no-await-in-loop -- sequential to avoid races on the registry write
        // Use plain if instead of ??= so React Compiler does not bail out.
        if (firstAddedId === null) firstAddedId = project.id;
      } catch {
        // Skip individual failures so the rest of the batch can proceed.
      }
    }
    setBulkAdding(false);
    onClose();
    if (firstAddedId) void openAdded(firstAddedId);
  };

  // Require an anchored path so going up does not strip a half-typed URL
  // scheme.
  const canBrowseUp = isAnchoredPath(query) && browse.canBrowseUp;

  const primaryAction = async () => {
    // Ask now if the debounced hint has not settled yet.
    const isRepo = targetSettled
      ? targetIsGitRepo
      : await throughCancel(() =>
          queryClient.ensureQueryData(
            fsIsGitRepoQueryOptions(submitTarget, scope),
          ),
        ).catch(() => false);
    if (isRepo) void submit(submitTarget);
    else void scanCurrentDir();
  };

  const onInputKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (
      confirmKeys.matches(e) ||
      (e.key === "Enter" && !isBrowseRow(highlighted))
    ) {
      e.preventDefault();
      e.stopPropagation();
      void primaryAction();
      return;
    }
    if (e.key === "ArrowLeft" && canBrowseUp && !leafFilter) {
      e.preventDefault();
      e.stopPropagation();
      browseUp();
      return;
    }
    if (e.key === "Backspace" && query === "") {
      e.preventDefault();
      onClose();
    }
  };

  const onResultsKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (confirmKeys.matches(e)) {
      e.preventDefault();
      e.stopPropagation();
      void bulkAdd();
    }
  };

  if (stage === "scanning") {
    return (
      <ScanningPanelView scanRoot={scanRoot} home={home} onCancel={exitScan} />
    );
  }

  if (stage === "results") {
    return (
      <ResultsPanelView
        scanRoot={scanRoot}
        home={home}
        results={scanResults}
        selected={selected}
        highlighted={highlighted}
        onHighlightChange={setHighlighted}
        onToggle={toggleSelected}
        onSelectAll={() => setSelected(new Set(scanResults))}
        onSelectNone={() => setSelected(new Set())}
        onBack={exitScan}
        onAdd={bulkAdd}
        bulkAdding={bulkAdding}
        onKeyDown={onResultsKeyDown}
        confirmKeys={confirmKeys.label}
      />
    );
  }

  return (
    <AddExistingFormView
      query={query}
      onQuery={setQuery}
      inputRef={inputRef}
      onInputKeyDown={onInputKeyDown}
      highlighted={highlighted}
      onHighlight={setHighlighted}
      browse={browse}
      registeredNames={
        new Set(
          listedDir === null
            ? []
            : filtered
                .filter((entry) =>
                  registeredPaths.has(`${listedDir}${entry.name}`),
                )
                .map((entry) => entry.name),
        )
      }
      targetIsGitRepo={targetIsGitRepo}
      canPrimary={
        targetIsGitRepo
          ? submitTarget.length > 0
          : scannable && !!listing && !error
      }
      pending={addProject.isPending}
      onPrimary={() => void primaryAction()}
      canBrowseUp={canBrowseUp}
      onAdd={(path) => void submit(path)}
      confirmKeys={confirmKeys.label}
      onPickFolder={scope.remote ? undefined : () => void pickViaDialog()}
    />
  );
}
