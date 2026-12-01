// The row's count stands in until the page's read arrives. A read that
// fails after one that answered isn't left standing, which would read as
// no changes.
export function changesState<File>(
  files: readonly File[] | undefined,
  statusError: unknown,
  rowCount: number | null,
): {
  failed: boolean;
  loading: boolean;
  changedCount: number | null;
  list: readonly File[];
} {
  const failed = statusError !== null && statusError !== undefined;
  return {
    failed,
    loading: files === undefined && !failed,
    changedCount: failed ? null : (files?.length ?? rowCount),
    list: failed ? [] : (files ?? []),
  };
}
