import { Pencil } from "lucide-react";
import { InlineEdit } from "../../primitives/inline-edit.tsx";
import { Button } from "../../primitives/button.tsx";
import { cn } from "../../lib/utils.ts";

export function DeviceRenameButtonView({
  label,
  onClick,
}: {
  label: string;
  onClick: () => void;
}) {
  return (
    <Button
      variant="ghost"
      size="xs"
      className="text-muted-foreground"
      aria-label={`Rename ${label}`}
      onClick={onClick}
    >
      <Pencil />
      Rename
    </Button>
  );
}

export function DeviceNameFieldView({
  deviceName,
  label,
  editing,
  onEditingChange,
  pending,
  onRename,
  className,
}: {
  deviceName: string;
  label: string;
  editing: boolean;
  onEditingChange: (next: boolean) => void;
  pending: boolean;
  onRename: (name: string) => void;
  // Shared by the text and the editor that replaces it, so opening Rename
  // doesn't make the name jump.
  className?: string;
}) {
  if (!editing) {
    return (
      <span className={cn("truncate text-sm font-medium", className)}>
        {deviceName}
      </span>
    );
  }
  return (
    <InlineEdit
      variant="text"
      value={deviceName}
      label={`${label} name`}
      pending={pending}
      onSave={onRename}
      onCancel={() => onEditingChange(false)}
      inputClassName={cn("w-48", className)}
    />
  );
}
