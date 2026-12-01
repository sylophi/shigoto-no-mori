import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Paths from "../Paths.ts";
import { dropsKeys, hintDocument, skip, unknownKeys } from "./importJson.ts";

export const fileSyncDocument = (name: string) =>
  Effect.gen(function* () {
    const path = yield* Path.Path;
    const { dataDir } = yield* Paths.Paths;
    return yield* hintDocument(path.join(dataDir, "file-sync", name));
  });

// Counted as a doubt for the import's verification.
export const countDropped = (
  name: string,
  doc: Option.Option<{ readonly [key: string]: unknown }>,
  container: string,
  entries: ReadonlyArray<unknown>,
  schema: Schema.Decoder<unknown>,
) =>
  Effect.gen(function* () {
    if (Option.isNone(doc)) return;
    const value = doc.value[container];
    const shaped =
      value === undefined ||
      (typeof value === "object" && value !== null && !Array.isArray(value));
    const extra = unknownKeys(doc.value, { schemaVersion: 0, [container]: 0 });
    if (
      !shaped ||
      extra.length > 0 ||
      entries.some(
        (entry) =>
          Option.isNone(Schema.decodeUnknownOption(schema)(entry)) ||
          dropsKeys(schema, entry),
      )
    ) {
      yield* skip(`file-sync/${name}`, container);
    }
  });
