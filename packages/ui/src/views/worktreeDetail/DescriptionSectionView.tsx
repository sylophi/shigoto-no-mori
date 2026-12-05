import type { Binding } from "../../lib/keymap.ts";
import { type RefObject, useLayoutEffect, useState } from "react";
import { Pencil } from "lucide-react";
import { Button } from "../../primitives/button.tsx";
import { IconButton } from "../../primitives/icon-button.tsx";
import { Markdown } from "../../primitives/markdown.tsx";
import { FOLD_FADE, ShowMoreButton } from "../../primitives/show-more.tsx";
import { Textarea } from "../../primitives/textarea.tsx";
import { useIsTruncated } from "../../hooks/useIsTruncated.ts";
import { cn } from "../../lib/utils.ts";

const PENCIL_ROOM = 32;

// The pencil takes no width from the text: narrowing the text could fold it,
// which would move the pencil and unfold it again.
export function DescriptionSectionView({
  description,
  remoteImage,
  onEdit,
}: {
  description: string;
  remoteImage?: (url: string) => Promise<string>;
  onEdit?: () => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const [bodyRef, truncated] = useIsTruncated<HTMLDivElement>(description);
  const pencilBeside = useOneLineWithRoom(
    bodyRef,
    description,
    onEdit !== undefined && !expanded && !truncated,
  );
  const showToggle = expanded || truncated;
  const pencil = onEdit && (
    <IconButton
      onClick={onEdit}
      aria-label="Edit description"
      className={cn(
        "text-muted-foreground/50 opacity-0 transition-opacity group-hover/description:opacity-100 focus-visible:opacity-100 phone:opacity-100",
        pencilBeside
          ? "absolute top-1/2 -right-1 -translate-y-1/2"
          : "mr-1 ml-auto",
      )}
    >
      <Pencil className="size-3.5" />
    </IconButton>
  );
  return (
    <section className="group/description space-y-3">
      <div className="relative">
        <div
          ref={bodyRef}
          className={cn(
            !expanded && "max-h-28 overflow-hidden",
            !expanded && truncated && FOLD_FADE,
          )}
        >
          <Markdown source={description} remoteImage={remoteImage} />
        </div>
        {pencilBeside && pencil}
      </div>
      {(showToggle || (pencil && !pencilBeside)) && (
        <div className="-mx-2 flex items-center gap-1">
          {showToggle && (
            <ShowMoreButton
              expanded={expanded}
              onToggle={() => setExpanded((open) => !open)}
            />
          )}
          {!pencilBeside && pencil}
        </div>
      )}
    </section>
  );
}

// Read off the text's own boxes, which the pencil laid over them doesn't move.
function useOneLineWithRoom(
  ref: RefObject<HTMLElement | null>,
  content: string,
  enabled: boolean,
): boolean {
  const [oneLine, setOneLine] = useState(false);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || !enabled) return;
    const check = () => {
      // The words' boxes alone: a range over the elements would answer their
      // full-width blocks too.
      const rects: DOMRect[] = [];
      const doc = el.ownerDocument;
      const words = doc.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      const range = doc.createRange();
      while (words.nextNode()) {
        range.selectNodeContents(words.currentNode);
        for (const rect of range.getClientRects()) {
          if (rect.width > 0) rects.push(rect);
        }
      }
      const first = rects[0];
      if (!first) return setOneLine(false);
      // Inline code sits taller than the words around it, so a line is told by
      // its middle.
      const middle = (first.top + first.bottom) / 2;
      const sameLine = rects.every(
        (r) => Math.abs((r.top + r.bottom) / 2 - middle) < first.height / 2,
      );
      const end = Math.max(...rects.map((r) => r.right));
      setOneLine(
        sameLine && end + PENCIL_ROOM <= el.getBoundingClientRect().right,
      );
    };
    check();
    const observer = new ResizeObserver(check);
    observer.observe(el);
    return () => observer.disconnect();
  }, [ref, content, enabled]);
  return enabled && oneLine;
}

export function DescriptionEditorView({
  draft,
  saving,
  onChange,
  onSave,
  onCancel,
  saveKeys,
}: {
  draft: string;
  saving: boolean;
  onChange: (draft: string) => void;
  onSave: () => void;
  onCancel: () => void;
  saveKeys: Binding;
}) {
  return (
    <section className="space-y-2">
      <Textarea
        // oxlint-disable-next-line jsx-a11y/no-autofocus -- intentional: editing
        autoFocus
        aria-label="Description"
        rows={8}
        value={draft}
        disabled={saving}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (saveKeys.matches(e)) {
            e.preventDefault();
            onSave();
          } else if (e.key === "Escape") {
            e.preventDefault();
            onCancel();
          }
        }}
        className="w-full resize-y px-3 py-2 font-mono text-sm"
      />
      <div className="flex justify-end gap-2">
        <Button variant="ghost" size="sm" onClick={onCancel} disabled={saving}>
          Cancel
        </Button>
        <Button
          size="sm"
          onClick={onSave}
          disabled={saving}
          keys={saveKeys.label}
          aria-keyshortcuts={saveKeys.aria}
        >
          Save
        </Button>
      </div>
    </section>
  );
}
