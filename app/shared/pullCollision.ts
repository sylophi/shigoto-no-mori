// Told once so the pull's landing and the transplant review never drift
// apart. `where` places the landing device when it is not the one
// speaking ("on MacBook").
export function pullFolderCollision(
  name: string,
  path: string,
  where = "here",
): string {
  return `A folder named ${name} already exists ${where} (${path}). Remove or rename it first.`;
}

// A shelved holder says so, since it's out of the sidebar's list.
export function pullBranchCollision(
  branch: string,
  holder: { readonly name: string; readonly shelved: boolean } | undefined,
  where = "on this device",
): string {
  if (holder === undefined) {
    return `${branch} already exists ${where}. Delete that branch first, or open it and pull normally.`;
  }
  return holder.shelved
    ? `${branch} is already checked out ${where} in ${holder.name}, which is shelved. Delete that worktree first, or unshelve it and pull normally.`
    : `${branch} is already checked out ${where} in ${holder.name}. Delete that worktree first, or open it and pull normally.`;
}

// Refs are a directory tree, so mirror/main is refused by a branch named
// mirror, and the other way round.
export function branchInTheWay(
  branch: string,
  local: readonly string[],
): string | undefined {
  return local.find(
    (name) => name.startsWith(`${branch}/`) || branch.startsWith(`${name}/`),
  );
}

export function pullBranchInTheWay(
  branch: string,
  inTheWay: string,
  where = "here",
): string {
  return `${branch} cannot be created ${where}: a branch named ${inTheWay} is in the way (git allows one of the two). Rename that branch first.`;
}

// `windows` is the copy's device's, where Developer Mode lets an
// unelevated app make symlinks.
export function symlinksRefusal(dir: string, windows: boolean): string {
  return `This worktree tracks symlinks, which can't be made where its copy would go (${dir}).${windows ? " Turn on Developer Mode in that device's Windows settings, then mirror again." : ""}`;
}
