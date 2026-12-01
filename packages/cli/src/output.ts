import { errorMessageOf } from "@shigomori/contracts/errors";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Schema from "effect/Schema";

export class Output extends Context.Service<
  Output,
  {
    readonly json: boolean;
    readonly stdoutColor: boolean;
    readonly stderrColor: boolean;
    readonly width: number;
    readonly binaryName: string;
  }
>()("sm/cli/Output") {}

class OutputFailed extends Schema.TaggedError<OutputFailed>()("OutputFailed", {
  stream: Schema.String,
  reason: Schema.String,
}) {
  override get message(): string {
    return `Couldn't write to ${this.stream}: ${this.reason}`;
  }
}

type Stream = {
  readonly name: string;
  readonly stream: NodeJS.WriteStream;
  ended: boolean;
  drained: Promise<void> | null;
};
const STDOUT: Stream = {
  name: "stdout",
  stream: process.stdout,
  ended: false,
  drained: null,
};
const STDERR: Stream = {
  name: "stderr",
  stream: process.stderr,
  ended: false,
  drained: null,
};

let failure: OutputFailed | undefined;

export const outputFailure = () => failure;

const stdoutGone = Deferred.makeUnsafe<void>();

export const READER_GONE = Symbol("reader gone");

export const untilReaderGone = Effect.raceFirst(
  Effect.as(Deferred.await(stdoutGone), READER_GONE),
);

export const watchStreams = () => {
  for (const each of [STDOUT, STDERR]) {
    each.stream.on("close", () => (each.ended = true));
    each.stream.on("error", (error: NodeJS.ErrnoException) => {
      each.ended = true;
      if (error.code === "EPIPE") {
        if (each === STDOUT) Deferred.doneUnsafe(stdoutGone, Exit.void);
        return;
      }
      failure ??= new OutputFailed({
        stream: each.name,
        reason: errorMessageOf(error),
      });
    });
  }
};

const drainOf = (to: Stream) => {
  to.drained ??= new Promise<void>((resolve) => {
    const done = () => {
      for (const event of ["drain", "error", "close"]) {
        to.stream.off(event, done);
      }
      to.drained = null;
      resolve();
    };
    for (const event of ["drain", "error", "close"]) to.stream.on(event, done);
  });
  return to.drained;
};

// Wait on drain in the same turn as write because Bun invokes write callbacks
// before the pipe accepts bytes.
const write = (to: Stream, text: string) =>
  Effect.callback<void>((resume) => {
    if (to.ended || to.stream.write(text)) {
      resume(Effect.void);
      return;
    }
    void drainOf(to).then(() => resume(Effect.void));
  });

export const out = (line: string) => write(STDOUT, `${line}\n`);

export const emit = (doc: unknown) => out(JSON.stringify(doc));

// Write to stderr directly because Bun's console.error colors terminal output
// red.
export const note = (line: string) => write(STDERR, `${line}\n`);

export const toStderr = (text: string) => write(STDERR, text);

// Fire-and-forget for finalizers so a blocked reader cannot stall exit.
export const toStderrNow = (text: string) =>
  Effect.sync(() => {
    if (!STDERR.ended) STDERR.stream.write(text);
  });

const paint = (text: string, code: string, enabled: boolean) =>
  enabled && text !== "" ? `\u001b[${code}m${text}\u001b[0m` : text;

export type Styles = ReturnType<typeof styles>;

export const styles = (color: boolean) => ({
  bold: (text: string) => paint(text, "1", color),
  dim: (text: string) => paint(text, "2", color),
  green: (text: string) => paint(text, "32", color),
  red: (text: string) => paint(text, "31", color),
  yellow: (text: string) => paint(text, "33", color),
  cyan: (text: string) => paint(text, "36", color),
});

const ANSI = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, "g");
const visibleWidth = (text: string) => [...text.replace(ANSI, "")].length;

export function alignRows(
  rows: ReadonlyArray<ReadonlyArray<string>>,
): ReadonlyArray<string> {
  const widths = (rows[0] ?? []).map((_, column) =>
    Math.max(...rows.map((row) => visibleWidth(row[column] ?? ""))),
  );
  return rows.map((row) =>
    row
      .map(
        (cell, column) =>
          cell + " ".repeat((widths[column] ?? 0) - visibleWidth(cell) + 2),
      )
      .join("")
      .trimEnd(),
  );
}

export function renderTable(
  header: ReadonlyArray<string>,
  rows: ReadonlyArray<ReadonlyArray<string>>,
  color: boolean,
): string {
  const [head = "", ...body] = alignRows([header, ...rows]);
  return [styles(color).dim(head), ...body].join("\n");
}
