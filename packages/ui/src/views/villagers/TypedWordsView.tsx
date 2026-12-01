import { useEffect } from "react";
import { useTypedText } from "../../hooks/useTypedText.ts";

// Sized for all the words up front, so nothing reflows as they type. Its own
// component, so only the words re-render.
export function TypedWordsView({
  words,
  delayMs,
  letterMs,
  onDone,
}: {
  words: string;
  delayMs?: number;
  letterMs?: number;
  onDone?: () => void;
}) {
  const shown = useTypedText(words, { delayMs, letterMs });
  const done = shown >= words.length;
  useEffect(() => {
    if (done) onDone?.();
  }, [done, onDone]);
  return (
    <>
      {/* Kept out of a selection, which the visible copy is in. */}
      <span className="sr-only select-none">{words}</span>
      <span aria-hidden>
        {words.slice(0, shown)}
        <span className="invisible">{words.slice(shown)}</span>
      </span>
    </>
  );
}
