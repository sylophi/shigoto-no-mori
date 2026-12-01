import {
  createContext,
  type ReactNode,
  use,
  useEffect,
  useRef,
  useState,
} from "react";

// Every visited device form stays mounted, so the footer's Save and Discard act
// on all of them at once.
interface SettingsEditor {
  isDirty: boolean;
  // A half-typed launcher row alone is not.
  canSave: boolean;
  isPending: boolean;
  isSuccess: boolean;
  // Never rejects: an editor surfaces its own failure (the mutation's
  // toast and its panel's banner) and stays dirty for a retry.
  save: () => Promise<void>;
  discard: () => void;
}

interface EditorSummary {
  isDirty: boolean;
  canSave: boolean;
  isPending: boolean;
  isSuccess: boolean;
}

interface EditorRegistry {
  register(id: string, editor: SettingsEditor): void;
  unregister(id: string): void;
}

const EditorRegistryContext = createContext<EditorRegistry | null>(null);

function summarize(editors: Iterable<SettingsEditor>): EditorSummary {
  const summary = {
    isDirty: false,
    canSave: false,
    isPending: false,
    isSuccess: false,
  };
  for (const editor of editors) {
    summary.isDirty ||= editor.isDirty;
    summary.canSave ||= editor.canSave;
    summary.isPending ||= editor.isPending;
    summary.isSuccess ||= editor.isSuccess;
  }
  return summary;
}

function sameSummary(a: EditorSummary, b: EditorSummary): boolean {
  return (
    a.isDirty === b.isDirty &&
    a.canSave === b.canSave &&
    a.isPending === b.isPending &&
    a.isSuccess === b.isSuccess
  );
}

// Editors re-register every render into a ref. Only a summary change re-renders
// the page, so a registration can't loop the render it came from.
export function useSettingsEditorRegistry() {
  const latest = useRef(new Map<string, SettingsEditor>());
  const [summary, setSummary] = useState<EditorSummary>(() => summarize([]));
  const [registry] = useState<EditorRegistry>(() => {
    const publish = () => {
      const next = summarize(latest.current.values());
      setSummary((prev) => (sameSummary(prev, next) ? prev : next));
    };
    return {
      register(id, editor) {
        latest.current.set(id, editor);
        publish();
      },
      unregister(id) {
        latest.current.delete(id);
        publish();
      },
    };
  });

  // In parallel: each editor settles its own outcome, so one slow or refusing peer
  // never holds the rest.
  const saveAll = async () => {
    const dirty = [...latest.current.values()].filter((e) => e.isDirty);
    await Promise.all(dirty.map((editor) => editor.save()));
  };
  const discardAll = () => {
    for (const editor of latest.current.values()) editor.discard();
  };

  return { registry, summary, saveAll, discardAll };
}

export function SettingsEditorRegistryProvider({
  registry,
  children,
}: {
  registry: EditorRegistry;
  children: ReactNode;
}) {
  return (
    <EditorRegistryContext value={registry}>{children}</EditorRegistryContext>
  );
}

// No dependency array on purpose: the registry wants the latest closures, and its
// summary comparison keeps that from re-rendering anything.
export function useRegisterSettingsEditor(
  id: string,
  editor: SettingsEditor,
): void {
  const registry = use(EditorRegistryContext);
  if (registry === null) {
    throw new Error(
      "useRegisterSettingsEditor must run inside SettingsEditorRegistryProvider",
    );
  }
  useEffect(() => {
    registry.register(id, editor);
  });
  useEffect(() => () => registry.unregister(id), [registry, id]);
}
