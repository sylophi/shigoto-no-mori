// Read as Go's encoding/json reads a struct: absent or null takes its zero
// value, an unmodeled key is dropped, and a wrong type fails the document.
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SchemaTransformation from "effect/SchemaTransformation";

const orZero = <S extends Schema.Top>(schema: S, zero: S["Type"]) =>
  Schema.NullOr(schema).pipe(
    Schema.decodeTo(
      Schema.toType(schema),
      SchemaTransformation.transform<S["Type"], S["Type"] | null>({
        decode: (value) => value ?? zero,
        encode: (value) => value,
      }),
    ),
    Schema.withDecodingDefaultKey(Effect.succeed(null)),
  );

export const text = orZero(Schema.String, "");
export const flag = orZero(Schema.Boolean, false);
export const count = orZero(Schema.Int, 0);
export const list = <S extends Schema.Top>(item: S) =>
  orZero(Schema.Array(item), []);
export const struct = <S extends Schema.Codec<unknown, unknown>>(schema: S) =>
  orZero(schema, Schema.decodeSync(schema)({}));
