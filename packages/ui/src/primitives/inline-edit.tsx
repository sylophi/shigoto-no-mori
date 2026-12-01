import { KEYS } from "../lib/keys.ts";
import { useRef, useState, type ReactNode } from "react";
import { Check, X } from "lucide-react";
import { cn } from "../lib/utils.ts";
import { Button } from "./button.tsx";
import { IconButton } from "./icon-button.tsx";
import { Input } from "./input.tsx";

// Pulled back by padding and border so starting an edit doesn't move the text.
const SIZES = {
  title: {
    input: "-ml-2.25 h-8 px-2 py-0 text-2xl font-medium tracking-tight",
    button: "p-1.5",
    icon: "size-4",
  },
  subtitle: {
    input: "-ml-1.75 h-5.5 px-1.5 py-0 text-sm",
    button: "p-1",
    icon: "size-3.5",
  },
  sm: {
    input: "h-7 px-2 py-1 text-sm",
    button: undefined,
    icon: "size-3.5",
  },
} as const;

// Clicking away saves. A blank or unchanged draft closes instead, and the
// caller closes a save once it lands.
export function InlineEdit({
  value,
  label,
  pending,
  onSave,
  onCancel,
  variant,
  size = "sm",
  sanitize,
  allowBlank = false,
  error,
  inputClassName,
}: {
  value: string;
  label: string;
  pending: boolean;
  onSave: (next: string) => void;
  onCancel: () => void;
  variant: "icons" | "text";
  size?: keyof typeof SIZES;
  sanitize?: (draft: string) => string;
  allowBlank?: boolean;
  error?: ReactNode;
  inputClassName?: string;
}) {
  const [draft, setDraft] = useState(value);
  const [seededFrom, setSeededFrom] = useState(value);

  // An untouched draft follows the stored value. One being typed in stays.
  if (value !== seededFrom) {
    setSeededFrom(value);
    if (draft === seededFrom) setDraft(value);
  }

  const next = draft.trim();
  const canSave = next !== value && (allowBlank || next !== "") && !pending;
  const save = () => {
    if (pending) return;
    if (canSave) onSave(next);
    else onCancel();
  };
  // Focus moving to the editor's own buttons isn't clicking away.
  const editor = useRef<HTMLSpanElement>(null);
  const { input, button, icon } = SIZES[size];

  const field = (
    <Input
      // oxlint-disable-next-line jsx-a11y/no-autofocus -- the edit was just asked for
      autoFocus
      type="text"
      aria-label={label}
      value={draft}
      selectOutsideChanges
      disabled={pending}
      onChange={(event) =>
        setDraft(sanitize ? sanitize(event.target.value) : event.target.value)
      }
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing) return;
        if (event.key === "Enter") {
          event.preventDefault();
          save();
        } else if (event.key === "Escape") {
          event.preventDefault();
          onCancel();
        }
      }}
      onBlur={(event) => {
        if (!editor.current?.contains(event.relatedTarget)) save();
      }}
      className={cn(
        "min-w-0",
        input,
        variant === "icons" && "flex-1",
        inputClassName,
      )}
    />
  );

  if (variant === "text") {
    return (
      <span
        ref={editor}
        className="flex min-w-0 flex-wrap items-center gap-1.5"
      >
        {field}
        <Button
          variant="outline"
          size="xs"
          disabled={!canSave}
          onClick={save}
          keys={KEYS.enter}
        >
          {pending ? "Saving…" : "Save"}
        </Button>
        <Button variant="ghost" size="xs" onClick={onCancel}>
          Cancel
        </Button>
        {error && <span className="basis-full">{error}</span>}
      </span>
    );
  }

  return (
    <span
      ref={editor}
      className="flex min-w-0 grow flex-wrap items-center gap-2"
    >
      {field}
      <IconButton
        onClick={save}
        disabled={pending}
        aria-label="Save"
        className={button}
      >
        <Check className={icon} />
      </IconButton>
      <IconButton
        onClick={onCancel}
        disabled={pending}
        aria-label="Cancel"
        className={button}
      >
        <X className={icon} />
      </IconButton>
      {error && <span className="basis-full">{error}</span>}
    </span>
  );
}
