import { useQuery } from "@tanstack/react-query";
import { PathSpan } from "@shigomori/ui/primitives/path-span.tsx";
import { useDestinationScope } from "@/hooks/remote/useHostScope";
import { runtimeInfoQueryOptions } from "@/hooks/system/useRuntimeInfo";

// Tildified against the landing machine's home, since the dialogs sit in the
// source's scope.
export function LandedPath({ path }: { path: string }) {
  const { data: runtime } = useQuery(
    runtimeInfoQueryOptions(useDestinationScope()),
  );
  return (
    <PathSpan
      path={path}
      home={runtime?.homedir ?? null}
      className="min-w-0 truncate font-mono text-xs text-muted-foreground"
      copyable
    />
  );
}
