import { ArchiveRestore, Trash2 } from "lucide-react";
import { Button } from "../../../primitives/button.tsx";

export function StashMovesView({
  busy,
  onRestore,
  onRestoreAndKeep,
  onDrop,
}: {
  busy: boolean;
  onRestore: () => void;
  onRestoreAndKeep: () => void;
  onDrop: () => void;
}) {
  return (
    <div className="flex flex-wrap items-center gap-1.5 pt-1">
      <Button variant="outline" size="xs" disabled={busy} onClick={onRestore}>
        <ArchiveRestore />
        Restore
      </Button>
      <Button
        variant="outline"
        size="xs"
        disabled={busy}
        onClick={onRestoreAndKeep}
      >
        <ArchiveRestore />
        Restore and keep it
      </Button>
      <Button
        variant="outline-destructive"
        size="xs"
        disabled={busy}
        onClick={onDrop}
      >
        <Trash2 />
        Drop
      </Button>
    </div>
  );
}
