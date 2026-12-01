import { Pencil } from "lucide-react";
import { IconButton } from "../../primitives/icon-button.tsx";
import { InlineEdit } from "../../primitives/inline-edit.tsx";
import { PathSpan } from "../../primitives/path-span.tsx";

export function WorktreeLocationView({
  path,
  home,
  rename,
}: {
  path: string;
  home: string | null;
  rename?: {
    editing: boolean;
    onEditingChange: (next: boolean) => void;
    pending: boolean;
    onRename: (name: string) => void;
  };
}) {
  const folder = path.slice(path.lastIndexOf("/") + 1);
  if (rename?.editing) {
    return (
      <span className="min-w-0 flex-1 phone:hidden">
        <InlineEdit
          variant="text"
          value={folder}
          label="Folder name"
          pending={rename.pending}
          onSave={rename.onRename}
          onCancel={() => rename.onEditingChange(false)}
          inputClassName="w-40 font-mono text-xs"
        />
      </span>
    );
  }
  return (
    <span className="group/rename flex min-w-0 flex-1 items-center phone:hidden">
      <PathSpan
        path={path}
        home={home}
        className="min-w-0 font-mono"
        copyable
      />
      {rename && (
        <IconButton
          aria-label={`Rename ${folder}`}
          onClick={() => rename.onEditingChange(true)}
          reveal
          className="group-hover/rename:opacity-100"
        >
          <Pencil className="size-3.5" />
        </IconButton>
      )}
    </span>
  );
}
