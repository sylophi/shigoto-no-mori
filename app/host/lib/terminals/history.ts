// Replayed, a query is answered again into whatever the program is doing
// now, so the history keeps none.
const QUERIES = new RegExp(
  [
    String.raw`\x1b\[[>=]?0?c`,
    String.raw`\x1b\[\??[56]n`,
    String.raw`\x1b\[\??\d+\$p`,
    String.raw`\x1b\[(?:1[134689]|2[01])t`,
    String.raw`\x1b\[>0?q`,
    String.raw`\x1b\[\?u`,
    String.raw`\x1bP[$+]q[^\x1b\x07]*(?:\x1b\\|\x07)`,
    String.raw`\x1b\](?:1[0-9]|4;\d+|52;[a-z]*);\?(?:\x1b\\|\x07)`,
  ].join("|"),
  "g",
);

const withoutQueries = (data: string): string => data.replace(QUERIES, "");

const HISTORY_LIMIT = 512 * 1024;

type Chunk = { readonly seq: number; readonly data: string };

export type History = {
  readonly append: (seq: number, data: string) => void;
  // Nothing once the ring no longer holds all of it.
  readonly since: (
    after: number,
  ) => { readonly data: string; readonly seq: number } | undefined;
  readonly all: () => { readonly data: string; readonly seq: number };
};

export function makeHistory(seq: number): History {
  const chunks: Chunk[] = [];
  let length = 0;
  let dropped = seq;
  let last = seq;
  return {
    append: (at, data) => {
      last = at;
      const kept = withoutQueries(data);
      if (kept.length === 0) return;
      chunks.push({ seq: at, data: kept });
      length += kept.length;
      while (length > HISTORY_LIMIT) {
        const first = chunks.shift();
        if (first === undefined) break;
        dropped = first.seq;
        length -= first.data.length;
      }
    },
    since: (after) => {
      if (after < dropped || after > last) return undefined;
      return {
        data: chunks
          .filter((chunk) => chunk.seq > after)
          .map((chunk) => chunk.data)
          .join(""),
        seq: last,
      };
    },
    all: () => ({
      data: chunks.map((chunk) => chunk.data).join(""),
      seq: last,
    }),
  };
}
