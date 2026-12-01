import { SubPageNotFoundView } from "./SubPageNotFoundView.tsx";

// The worktrees query is silent on error (the sidebar owns that toast), so a
// failed list needs its own retry here or it would read as a deleted worktree.
export function WorktreeMissingView({
  isPending,
  isError,
  deleted,
  refetch,
  onBack,
}: {
  isPending: boolean;
  isError: boolean;
  deleted: boolean;
  refetch: () => void;
  onBack: () => void;
}) {
  if (isPending) return null;
  if (isError) {
    return (
      <SubPageNotFoundView
        onBack={onBack}
        message="Couldn't load worktrees."
        action={{ label: "Retry", onClick: refetch }}
      />
    );
  }
  return (
    <SubPageNotFoundView
      onBack={onBack}
      message={deleted ? "This worktree was deleted." : "Worktree not found."}
    />
  );
}
