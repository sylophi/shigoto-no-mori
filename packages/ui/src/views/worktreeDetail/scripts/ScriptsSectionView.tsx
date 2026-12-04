import type { ReactNode } from "react";
import { Button } from "../../../primitives/button.tsx";
import { Skeleton } from "../../../primitives/skeleton.tsx";
import { ScriptListView } from "./ScriptListView.tsx";

export function ScriptsSectionView({
  loading,
  packageScripts,
  lifecycle,
  onConfigure,
}: {
  loading: boolean;
  packageScripts?: ReactNode;
  lifecycle: ReactNode[];
  onConfigure?: () => void;
}) {
  if (loading) {
    return (
      <div className="space-y-1" aria-label="Loading scripts">
        <Skeleton className="h-7 w-full" />
        <Skeleton className="h-7 w-full" />
      </div>
    );
  }
  return (
    <div className="space-y-4">
      {packageScripts}

      {lifecycle.length > 0 && (
        <div className="space-y-2">
          <div className="flex items-center gap-1.5 pl-4.5 text-xs">
            <span className="font-mono text-muted-foreground">Lifecycle</span>
          </div>
          <ScriptListView>{lifecycle}</ScriptListView>
        </div>
      )}

      {lifecycle.length === 0 && onConfigure && (
        <Button
          variant="ghost"
          size="xs"
          onClick={onConfigure}
          className="-ml-2 font-normal text-muted-foreground"
        >
          Configure setup or teardown scripts →
        </Button>
      )}
    </div>
  );
}
