import { GitStateCoreSchema } from "@shigomori/contracts/modules/mirror";
import * as Arr from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

export type GitStateCore = typeof GitStateCoreSchema.Type;

// A table of JSON values by key, saved whole. A row this build can't read is left out.
export const keyedJsonStore = <S extends Schema.Codec<unknown, unknown>>(
  table: string,
  columns: { readonly key: string; readonly value: string },
  schema: S,
  span: string,
) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const json = Schema.fromJsonString(schema);
    const decode = Schema.decodeUnknownOption(json);
    const encode = Schema.encodeSync(json);
    const load = sql<Record<string, string>>`SELECT ${sql(columns.key)}, ${sql(
      columns.value,
    )} FROM ${sql(table)}`.pipe(
      Effect.map((rows) =>
        Object.fromEntries(
          rows.flatMap((row) =>
            Option.match(decode(row[columns.value]), {
              onNone: () => [],
              onSome: (value) => [[row[columns.key], value] as const],
            }),
          ),
        ),
      ),
      Effect.orDie,
      Effect.withSpan(`${span}.load`),
    );
    const save = Effect.fn(`${span}.save`)(function* (
      entries: Record<string, S["Type"]>,
    ) {
      const rows = Object.entries(entries).map(([key, value]) => ({
        [columns.key]: key,
        [columns.value]: encode(value),
      }));
      yield* sql.withTransaction(
        Effect.gen(function* () {
          yield* sql`DELETE FROM ${sql(table)}`;
          if (Arr.isArrayNonEmpty(rows)) {
            yield* sql`INSERT INTO ${sql(table)} ${sql.insert(rows)}`;
          }
        }),
      );
    }, Effect.orDie);
    return { load, save };
  });

// So a restart resumes the follow rule rather than falling back to ancestry.
export class MirrorAgreements extends Context.Service<
  MirrorAgreements,
  {
    // By session id.
    readonly load: Effect.Effect<Record<string, GitStateCore>>;
    readonly save: (
      agreed: Record<string, GitStateCore>,
    ) => Effect.Effect<void>;
  }
>()("sm/engine/MirrorAgreements") {}

export const layer = Layer.effect(
  MirrorAgreements,
  keyedJsonStore(
    "mirror_agreements",
    { key: "session", value: "state" },
    GitStateCoreSchema,
    "MirrorAgreements",
  ),
);
