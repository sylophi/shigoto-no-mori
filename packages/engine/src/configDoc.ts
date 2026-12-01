// Keys are the JSON field names, dotted for nesting (scripts.setup).
import * as Schema from "effect/Schema";
import * as SchemaAST from "effect/SchemaAST";
import {
  isCarryOverEntry,
  isLauncherCommand,
} from "@shigomori/contracts/schemas/config";
import { isAnchoredHere } from "./canonicalPath.ts";

export type ConfigDoc = { [key: string]: unknown };

export type ConfigKey = {
  readonly name: string;
  readonly kind: "boolean" | "string" | "enum" | "int" | "list";
  readonly choices: ReadonlyArray<string>;
  // Undefined when the key is genuinely unset.
  readonly default: unknown;
  // `set` refuses to clear it, and a whole document must carry it.
  readonly required: boolean;
  readonly verbs: string | undefined;
  readonly entryProblem: ((entry: unknown) => string | undefined) | undefined;
};

const isObject = (value: unknown): value is ConfigDoc =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const literalsOf = (ast: SchemaAST.AST): ReadonlyArray<string> =>
  SchemaAST.isLiteral(ast)
    ? [String(ast.literal)]
    : SchemaAST.isUnion(ast)
      ? ast.types.flatMap(literalsOf)
      : [];

// A field of any other shape fails at load, so a new kind of setting can't
// slip through as text.
function kindOf(
  name: string,
  members: ReadonlyArray<SchemaAST.AST>,
): ConfigKey["kind"] {
  const [only] = members;
  if (members.every((member) => literalsOf(member).length > 0)) return "enum";
  if (members.length === 1 && only !== undefined) {
    if (SchemaAST.isBoolean(only)) return "boolean";
    if (SchemaAST.isNumber(only)) return "int";
    if (SchemaAST.isArrays(only)) return "list";
    if (SchemaAST.isString(only)) return "string";
  }
  throw new Error(`The setting ${name} has a kind of value sm can't set.`);
}

// `order` first, then any field it doesn't name, so a setting the schema
// gains needs nothing else updated.
export function settingKeys(
  fields: ReadonlyArray<{
    readonly path: ReadonlyArray<string>;
    readonly ast: SchemaAST.AST;
  }>,
  defaults: { readonly [name: string]: unknown },
  order: ReadonlyArray<string>,
  lists: {
    readonly [name: string]: {
      readonly verbs?: string;
      readonly entryProblem: (entry: unknown) => string | undefined;
    };
  },
): ReadonlyArray<ConfigKey> {
  const byName = new Map(fields.map(({ path, ast }) => [path.join("."), ast]));
  const names = [
    ...order.filter((name) => byName.has(name)),
    ...[...byName.keys()].filter((name) => !order.includes(name)),
  ];
  return names.map((name) => {
    const ast = byName.get(name) as SchemaAST.AST;
    const members = SchemaAST.isUnion(ast) ? ast.types : [ast];
    const present = members.filter((member) => !SchemaAST.isUndefined(member));
    const kind = kindOf(
      name,
      present
        .flatMap((member) =>
          SchemaAST.isUnion(member) ? member.types : [member],
        )
        .filter((member) => !SchemaAST.isNull(member)),
    );
    const choices = kind === "enum" ? literalsOf(ast) : [];
    return {
      name,
      kind,
      choices,
      default: defaults[name],
      required: present.length === members.length,
      verbs: lists[name]?.verbs,
      entryProblem: lists[name]?.entryProblem,
    };
  });
}

// A null parent clears everything under it, so its fields read as absent.
export function docGet(
  doc: ConfigDoc,
  name: string,
): readonly [value: unknown, present: boolean, wrongParent?: string] {
  const parts = name.split(".");
  let current: unknown = doc;
  for (const [index, part] of parts.entries()) {
    if (!isObject(current)) {
      return [undefined, false, parts.slice(0, index).join(".")];
    }
    if (!(part in current)) return [undefined, false];
    current = current[part];
    if (current === null && index < parts.length - 1) return [undefined, false];
  }
  return [current, true];
}

export function docSet(doc: ConfigDoc, name: string, value: unknown): void {
  const parts = name.split(".");
  const last = parts.pop() as string;
  let current = doc;
  for (const part of parts) {
    const child = current[part];
    if (!isObject(child)) current[part] = {};
    current = current[part] as ConfigDoc;
  }
  current[last] = value;
}

// So clearing scripts.teardown doesn't leave `"scripts": {}` behind.
export function docDelete(doc: ConfigDoc, name: string): void {
  const parts = name.split(".");
  const parents: ConfigDoc[] = [doc];
  let current = doc;
  for (const part of parts.slice(0, -1)) {
    const child = current[part];
    if (!isObject(child)) return;
    parents.push(child);
    current = child;
  }
  delete current[parts[parts.length - 1] as string];
  for (let index = parents.length - 1; index > 0; index--) {
    if (Object.keys(parents[index] as ConfigDoc).length !== 0) break;
    delete (parents[index - 1] as ConfigDoc)[parts[index - 1] as string];
  }
}

// A null deletes its key. An object its nulls empty goes too, but an empty
// object saved stays.
export function savedConfigDoc(saved: ConfigDoc): ConfigDoc {
  const doc: ConfigDoc = {};
  for (const [name, value] of Object.entries(saved)) {
    if (value === null) continue;
    if (!isObject(value)) {
      doc[name] = value;
      continue;
    }
    const kept = savedConfigDoc(value);
    if (Object.keys(kept).length === 0 && Object.keys(value).length !== 0) {
      continue;
    }
    doc[name] = kept;
  }
  return doc;
}

export const launcherProblem = (entry: unknown) => {
  if (!isObject(entry)) return "entries must be objects";
  if (isLauncherCommand(entry)) return undefined;
  const missing = ["id", "label", "command"].find(
    (field) => !Schema.is(Schema.NonEmptyString)(entry[field]),
  );
  return `entries need a non-empty ${missing ?? "id"}`;
};

export const launcherIdProblem = (entry: unknown) =>
  typeof entry === "string" ? undefined : "entries must be strings";

export const carryOverProblem = (entry: unknown) => {
  if (!isObject(entry)) return "entries must be objects";
  if (isCarryOverEntry(entry)) return undefined;
  return isCarryOverEntry({ ...entry, mode: "copy" })
    ? "entries need mode copy or symlink"
    : "entries need a path inside the project root";
};

// A null clears its key, so it passes wherever the key may be absent.
export function documentProblem(
  keys: ReadonlyArray<ConfigKey>,
  doc: ConfigDoc,
): string | undefined {
  for (const key of keys) {
    const [value, present, wrongParent] = docGet(doc, key.name);
    if (wrongParent !== undefined) return `${wrongParent} must be an object.`;
    if (!present || value === null) {
      if (key.required) return `${key.name} is required.`;
      continue;
    }
    const problem = valueProblem(key, value);
    if (problem !== undefined) return problem;
  }
  return undefined;
}

function valueProblem(key: ConfigKey, value: unknown): string | undefined {
  switch (key.kind) {
    case "boolean":
      return typeof value === "boolean"
        ? undefined
        : `${key.name} must be a boolean.`;
    case "string":
      if (typeof value !== "string") return `${key.name} must be a string.`;
      // An empty one reads as unset.
      if (
        key.name === "customWorktreePath" &&
        value.trim() !== "" &&
        !isAnchoredHere(value.trim())
      ) {
        return `${key.name} must be an absolute path.`;
      }
      return key.required && value.trim() === ""
        ? `${key.name} is required.`
        : undefined;
    case "enum":
      if (typeof value !== "string") return `${key.name} must be a string.`;
      return key.choices.includes(value)
        ? undefined
        : `${key.name} must be one of: ${key.choices.join(", ")}.`;
    case "int":
      return Number.isSafeInteger(value) && (value as number) > 0
        ? undefined
        : `${key.name} must be a positive integer.`;
    case "list": {
      if (!Array.isArray(value)) return `${key.name} must be an array.`;
      for (const entry of value) {
        const problem = key.entryProblem?.(entry);
        if (problem !== undefined) return `${key.name}: ${problem}.`;
      }
      return undefined;
    }
  }
}
