export function reorderProjects<T extends { id: string }>(
  items: readonly T[],
  draggedId: string,
  targetId: string,
  position: "before" | "after",
): readonly T[] {
  if (draggedId === targetId) return items;

  const draggedIndex = items.findIndex((p) => p.id === draggedId);
  if (draggedIndex < 0) return items;

  const next = [...items];
  const [dragged] = next.splice(draggedIndex, 1);
  if (!dragged) return items;

  const targetIndex = next.findIndex((p) => p.id === targetId);
  if (targetIndex < 0) return items;

  next.splice(position === "after" ? targetIndex + 1 : targetIndex, 0, dragged);
  return next;
}
