import {
  type CustomPort,
  CustomPortSchema,
  MAX_CUSTOM_PORTS,
  patchedPorts,
} from "@shigomori/contracts/schemas/ports";
import type { ShigomoriWorktreeData } from "@shigomori/contracts/schemas";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

// `describedAt` (0 for never) orders describes rather than dating them: past
// any stamp this copy holds, so a mirror keeps the later pair even when one's
// clock is behind.
export type Description = {
  readonly title: string;
  readonly description: string;
  readonly describedAt: number;
};

export class TooManyPorts extends Schema.TaggedError<TooManyPorts>()(
  "TooManyPorts",
  { max: Schema.Int },
) {
  override get message(): string {
    return `A worktree keeps at most ${this.max} ports.`;
  }
}

export class WorktreeData extends Context.Service<
  WorktreeData,
  {
    readonly description: (
      projectId: string,
      worktreeId: string,
    ) => Effect.Effect<Description>;
    readonly descriptionsByProject: (
      projectId: string,
    ) => Effect.Effect<ReadonlyMap<string, Description>>;
    readonly document: (
      projectId: string,
      worktreeId: string,
    ) => Effect.Effect<ShigomoriWorktreeData | null>;
    // Over the pair as stored when the write lands, so a describe in between
    // isn't undone. An empty value clears its field.
    readonly describe: (
      projectId: string,
      worktreeId: string,
      change: { readonly title?: string; readonly description?: string },
    ) => Effect.Effect<Description>;
    // Stored only when described after the pair here, so a carry that read a
    // stale side can't undo a newer describe.
    readonly carry: (
      projectId: string,
      worktreeId: string,
      described: Description,
    ) => Effect.Effect<boolean>;
    readonly setPorts: (
      projectId: string,
      worktreeId: string,
      ports: ReadonlyArray<CustomPort>,
    ) => Effect.Effect<void>;
    // `remove` goes first, then each `put` entry replaces one on its number.
    readonly patchPorts: (
      projectId: string,
      worktreeId: string,
      patch: {
        readonly remove?: ReadonlyArray<number> | undefined;
        readonly put?: ReadonlyArray<CustomPort> | undefined;
      },
    ) => Effect.Effect<void, TooManyPorts>;
    readonly move: (
      projectId: string,
      from: string,
      to: string,
    ) => Effect.Effect<void>;
    readonly forget: (
      projectId: string,
      worktreeId: string,
    ) => Effect.Effect<void>;
    readonly forgetProject: (projectId: string) => Effect.Effect<void>;
    readonly kept: Effect.Effect<
      ReadonlyArray<{ readonly projectId: string; readonly worktreeId: string }>
    >;
  }
>()("sm/engine/WorktreeData") {}

export const NO_DESCRIPTION: Description = {
  title: "",
  description: "",
  describedAt: 0,
};

type Row = {
  readonly title: string | null;
  readonly description: string | null;
  readonly described_at: number | null;
};

const descriptionOf = (row: Row | undefined): Description =>
  row === undefined
    ? NO_DESCRIPTION
    : {
        title: row.title ?? "",
        description: row.description ?? "",
        describedAt: row.described_at ?? 0,
      };

const orNull = (value: string) => (value === "" ? null : value);

const PortsSchema = Schema.Array(CustomPortSchema).check(
  Schema.isMaxLength(MAX_CUSTOM_PORTS),
);
const PortsText = Schema.fromJsonString(PortsSchema);

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  const read = (projectId: string, worktreeId: string) =>
    sql<Row>`SELECT title, description, described_at FROM worktree_data
      WHERE project_id = ${projectId} AND worktree_id = ${worktreeId}`.pipe(
      Effect.map(([row]) => descriptionOf(row)),
    );

  const write = (
    projectId: string,
    worktreeId: string,
    described: Description,
  ) =>
    sql`INSERT INTO worktree_data ${sql.insert({
      project_id: projectId,
      worktree_id: worktreeId,
      title: orNull(described.title),
      description: orNull(described.description),
      described_at: described.describedAt,
    })} ON CONFLICT (project_id, worktree_id) DO UPDATE SET
      title = excluded.title,
      description = excluded.description,
      described_at = excluded.described_at`;

  const description = Effect.fn("WorktreeData.description")(function* (
    projectId: string,
    worktreeId: string,
  ) {
    return yield* read(projectId, worktreeId);
  }, Effect.orDie);

  const descriptionsByProject = Effect.fn("WorktreeData.descriptionsByProject")(
    function* (projectId: string) {
      const rows = yield* sql<Row & { readonly worktree_id: string }>`
        SELECT worktree_id, title, description, described_at FROM worktree_data
        WHERE project_id = ${projectId}`;
      const map = new Map<string, Description>();
      for (const row of rows) map.set(row.worktree_id, descriptionOf(row));
      return map as ReadonlyMap<string, Description>;
    },
    Effect.orDie,
  );

  const describe = Effect.fn("WorktreeData.describe")(function* (
    projectId: string,
    worktreeId: string,
    change: { readonly title?: string; readonly description?: string },
  ) {
    const now = yield* Clock.currentTimeMillis;
    return yield* sql.withTransaction(
      Effect.gen(function* () {
        const stored = yield* read(projectId, worktreeId);
        const next = {
          title: change.title ?? stored.title,
          description: change.description ?? stored.description,
          describedAt: Math.max(now, stored.describedAt + 1),
        };
        yield* write(projectId, worktreeId, next);
        return next;
      }),
    );
  }, Effect.orDie);

  const carry = Effect.fn("WorktreeData.carry")(function* (
    projectId: string,
    worktreeId: string,
    described: Description,
  ) {
    return yield* sql.withTransaction(
      Effect.gen(function* () {
        const stored = yield* read(projectId, worktreeId);
        if (described.describedAt <= stored.describedAt) return false;
        yield* write(projectId, worktreeId, described);
        return true;
      }),
    );
  }, Effect.orDie);

  // A column that doesn't parse reads as none.
  const ports = Effect.fn("WorktreeData.ports")(function* (
    projectId: string,
    worktreeId: string,
  ) {
    const [row] = yield* sql<{ ports: string | null }>`SELECT ports
      FROM worktree_data
      WHERE project_id = ${projectId} AND worktree_id = ${worktreeId}`;
    if (row === undefined || row.ports === null) return [];
    return Option.getOrElse(
      Schema.decodeOption(PortsText)(row.ports),
      () => [],
    );
  }, Effect.orDie);

  const setPorts = Effect.fn("WorktreeData.setPorts")(function* (
    projectId: string,
    worktreeId: string,
    added: ReadonlyArray<CustomPort>,
  ) {
    yield* sql`INSERT INTO worktree_data ${sql.insert({
      project_id: projectId,
      worktree_id: worktreeId,
      ports: added.length === 0 ? null : JSON.stringify(added),
    })} ON CONFLICT (project_id, worktree_id) DO UPDATE SET
      ports = excluded.ports`;
  }, Effect.orDie);

  const patchPorts = Effect.fn("WorktreeData.patchPorts")(function* (
    projectId: string,
    worktreeId: string,
    patch: {
      readonly remove?: ReadonlyArray<number> | undefined;
      readonly put?: ReadonlyArray<CustomPort> | undefined;
    },
  ) {
    yield* sql
      .withTransaction(
        Effect.gen(function* () {
          const next = patchedPorts(yield* ports(projectId, worktreeId), patch);
          if (next.length > MAX_CUSTOM_PORTS) {
            return yield* new TooManyPorts({ max: MAX_CUSTOM_PORTS });
          }
          yield* setPorts(projectId, worktreeId, next);
        }),
      )
      .pipe(Effect.catchTag("SqlError", Effect.die));
  });

  const move = Effect.fn("WorktreeData.move")(function* (
    projectId: string,
    from: string,
    to: string,
  ) {
    yield* sql.withTransaction(
      Effect.all([
        // Only what `from` brings replaces `to`'s, so a move undone twice keeps
        // its data.
        sql`DELETE FROM worktree_data
            WHERE project_id = ${projectId} AND worktree_id = ${to}
            AND EXISTS (SELECT 1 FROM worktree_data
              WHERE project_id = ${projectId} AND worktree_id = ${from})`,
        sql`UPDATE worktree_data SET worktree_id = ${to}
            WHERE project_id = ${projectId} AND worktree_id = ${from}`,
      ]),
    );
  }, Effect.orDie);

  const forget = Effect.fn("WorktreeData.forget")(function* (
    projectId: string,
    worktreeId: string,
  ) {
    yield* sql`DELETE FROM worktree_data
      WHERE project_id = ${projectId} AND worktree_id = ${worktreeId}`;
  }, Effect.orDie);

  const kept = sql<{ project_id: string; worktree_id: string }>`
    SELECT project_id, worktree_id FROM worktree_data`.pipe(
    Effect.map((rows) =>
      rows.map(({ project_id, worktree_id }) => ({
        projectId: project_id,
        worktreeId: worktree_id,
      })),
    ),
    Effect.orDie,
    Effect.withSpan("WorktreeData.kept"),
  );

  const forgetProject = Effect.fn("WorktreeData.forgetProject")(function* (
    projectId: string,
  ) {
    yield* sql`DELETE FROM worktree_data WHERE project_id = ${projectId}`;
  }, Effect.orDie);

  const document = Effect.fn("WorktreeData.document")(function* (
    projectId: string,
    worktreeId: string,
  ) {
    const [row] = yield* sql<Row & { readonly ports: string | null }>`
      SELECT title, description, described_at, ports FROM worktree_data
      WHERE project_id = ${projectId} AND worktree_id = ${worktreeId}`;
    if (row === undefined) return null;
    const described = descriptionOf(row);
    const custom =
      row.ports === null
        ? []
        : Option.getOrElse(Schema.decodeOption(PortsText)(row.ports), () => []);
    const doc: ShigomoriWorktreeData = {
      ...(custom.length > 0 && { ports: [...custom] }),
      ...(described.title !== "" && { title: described.title }),
      ...(described.description !== "" && {
        description: described.description,
      }),
      ...(described.describedAt > 0 && { describedAt: described.describedAt }),
    };
    return Object.keys(doc).length === 0 ? null : doc;
  }, Effect.orDie);

  return WorktreeData.of({
    description,
    descriptionsByProject,
    document,
    describe,
    carry,
    setPorts,
    patchPorts,
    move,
    forget,
    forgetProject,
    kept,
  });
});

export const layer = Layer.effect(WorktreeData, make);
