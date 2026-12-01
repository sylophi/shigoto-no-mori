// Whole-file writes through a renamed temp sibling, so a reader (the
// terminal `sm` included) never sees one half written.
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Random from "effect/Random";
import * as Schema from "effect/Schema";
import type { ContractSchema } from "@shigomori/contracts/contract";

class JsonFileError extends Schema.TaggedError<JsonFileError>()(
  "JsonFileError",
  { path: Schema.String, cause: Schema.Defect() },
) {
  override get message(): string {
    return `Failed to read ${this.path}`;
  }
}

export const readJson = <S extends ContractSchema>(path: string, schema: S) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    if (!(yield* fs.exists(path))) return null;
    const raw = yield* fs.readFileString(path);
    return yield* Schema.decodeEffect(Schema.fromJsonString(schema))(raw);
  }).pipe(Effect.mapError((cause) => new JsonFileError({ path, cause })));

export const writeJson = (filePath: string, value: unknown) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    yield* fs.makeDirectory(path.dirname(filePath), { recursive: true });
    const temp = `${filePath}.tmp.${(yield* Random.nextInt).toString(36)}`;
    yield* fs.writeFileString(temp, `${JSON.stringify(value, null, 2)}\n`);
    yield* fs
      .rename(temp, filePath)
      .pipe(Effect.tapError(() => Effect.ignore(fs.remove(temp))));
  });
