import { queryOptions, useQuery, useQueryClient } from "@tanstack/react-query";
import type { FileDiffContentsLoader } from "@pierre/diffs";
import type { WorktreeFile } from "@shigomori/contracts/schemas";
import { type HostScope, useHostScope } from "@/hooks/remote/useHostScope";
import { gatedHostReadMeta } from "@/lib/queryClientOptions";

// Nothing watches plain files for edits, so it goes stale fast and is
// refetched on focus, showing what an editor saved.
export function worktreeFileQuery(
  { api, keys }: Pick<HostScope, "api" | "keys">,
  projectId: string,
  worktreeId: string,
  path: string,
) {
  return queryOptions<WorktreeFile>({
    queryKey: keys.worktreeFile(projectId, worktreeId, path),
    queryFn: ({ signal }) =>
      api.run(api.worktrees.readFile({ projectId, worktreeId, path }), {
        signal,
      }),
    // Stepping between files already looked at doesn't read (and, from a peer,
    // ship) each one again.
    staleTime: 5_000,
    // Each file looked at leaves its contents behind, so only a recent one is
    // kept.
    gcTime: 60_000,
  });
}

export function useWorktreeFile(
  projectId: string,
  worktreeId: string,
  path: string,
) {
  const scope = useHostScope();
  return useQuery({
    ...worktreeFileQuery(scope, projectId, worktreeId, path),
    // A peer without the grant refusing is a state, not an error.
    meta: gatedHostReadMeta(scope.remote, "Couldn't read the file"),
  });
}

function gitBlobQuery(
  { api, keys }: Pick<HostScope, "api" | "keys">,
  projectId: string,
  worktreeId: string,
  oid: string,
  path: string,
) {
  return queryOptions<WorktreeFile>({
    queryKey: keys.gitBlob(projectId, worktreeId, oid, path),
    queryFn: ({ signal }) =>
      api.run(api.worktrees.readBlob({ projectId, worktreeId, oid, path }), {
        signal,
      }),
    staleTime: Infinity,
    gcTime: 60_000,
    // A diff can hold dozens of them, and the side shows its own error.
    meta: { silentError: true },
  });
}

export function useGitBlob(
  projectId: string,
  worktreeId: string,
  oid: string,
  path: string,
  enabled: boolean,
) {
  const scope = useHostScope();
  return useQuery({
    ...gitBlobQuery(scope, projectId, worktreeId, oid, path),
    enabled,
  });
}

// Only for a patch that names its blobs in full (namesBlobsInFull).
export function useDiffSides(
  projectId: string,
  worktreeId: string,
): FileDiffContentsLoader {
  const queryClient = useQueryClient();
  const scope = useHostScope();
  const side = async (oid: string | undefined, name: string) => {
    if (oid === undefined) throw new Error(`No blob for ${name}`);
    const file = await queryClient.fetchQuery(
      gitBlobQuery(scope, projectId, worktreeId, oid, name),
    );
    if (file.kind !== "text") throw new Error(`No text for ${name}`);
    return { name, contents: file.contents };
  };
  return async (fileDiff) => {
    const [oldFile, newFile] = await Promise.all([
      side(fileDiff.prevObjectId, fileDiff.prevName ?? fileDiff.name),
      side(fileDiff.newObjectId, fileDiff.name),
    ]);
    return { oldFile, newFile };
  };
}

// Relative to the file's folder, or to the worktree's root from a leading
// slash, as GitHub shows it.
export function useWorktreeImage(
  projectId: string,
  worktreeId: string,
  markdownPath: string,
): (src: string) => Promise<string> {
  const queryClient = useQueryClient();
  const scope = useHostScope();
  return async (src) => {
    const path = decodeURIComponent(
      new URL(
        src,
        `file:///${markdownPath.split("/").map(encodeURIComponent).join("/")}`,
      ).pathname.slice(1),
    );
    const file = await queryClient.fetchQuery({
      ...worktreeFileQuery(scope, projectId, worktreeId, path),
      meta: { silentError: true },
    });
    if (file.kind === "media" && file.mime.startsWith("image/")) {
      return `data:${file.mime};base64,${file.base64}`;
    }
    if (file.kind === "text" && /\.svg$/i.test(path)) {
      return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(file.contents)}`;
    }
    throw new Error(`Not an image: ${path}`);
  };
}
