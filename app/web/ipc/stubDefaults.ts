// Derives empty fallback values from output schemas. Rejects enums and unions
// unless fabricateArms is true.
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as SchemaAST from "effect/SchemaAST";
import type { ContractSchema } from "@shigomori/contracts/contract";

export const NO_STRUCTURAL_STUB = Symbol("no structural stub");

const SCALAR_CANDIDATES: readonly unknown[] = [undefined, false, 0, "", null];

export type StubOptions = {
  fabricateArms: boolean;
};

export function stubValueFor(
  schema: ContractSchema,
  opts: StubOptions,
): unknown | typeof NO_STRUCTURAL_STUB {
  // Fresh [] and {} per call so stubs never share mutable references.
  for (const candidate of [...SCALAR_CANDIDATES, [], {}]) {
    const result = Schema.decodeUnknownResult(schema)(candidate);
    if (Result.isSuccess(result)) return result.success;
  }
  return stubFromAst(schema.ast, opts);
}

function stubFromAst(
  ast: SchemaAST.AST,
  opts: StubOptions,
): unknown | typeof NO_STRUCTURAL_STUB {
  // Unwrap strict struct declarations to stub their underlying object schema.
  if (
    SchemaAST.isDeclaration(ast) &&
    ast.typeParameters.length === 1 &&
    ast.typeParameters[0] !== undefined &&
    SchemaAST.isObjects(ast.typeParameters[0])
  ) {
    return stubFromAst(ast.typeParameters[0], opts);
  }
  if (SchemaAST.isObjects(ast)) {
    const out: Record<string, unknown> = {};
    for (const field of ast.propertySignatures) {
      if (SchemaAST.isOptional(field.type)) continue;
      const value = stubValueFor(Schema.make(field.type), opts);
      if (value === NO_STRUCTURAL_STUB) return NO_STRUCTURAL_STUB;
      if (value !== undefined) out[String(field.name)] = value;
    }
    return out;
  }
  if (!opts.fabricateArms) return NO_STRUCTURAL_STUB;
  if (SchemaAST.isLiteral(ast)) return ast.literal;
  if (SchemaAST.isUnion(ast)) {
    const first = ast.types[0];
    return first === undefined
      ? NO_STRUCTURAL_STUB
      : stubValueFor(Schema.make(first), opts);
  }
  if (SchemaAST.isString(ast)) return "unavailable";
  if (SchemaAST.isNumber(ast)) return 0;
  return NO_STRUCTURAL_STUB;
}
