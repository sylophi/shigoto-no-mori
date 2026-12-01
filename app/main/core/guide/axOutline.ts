import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

const AxValueSchema = Schema.Struct({ value: Schema.optional(Schema.Unknown) });
type AxValue = typeof AxValueSchema.Type;
const AxNodeSchema = Schema.Struct({
  nodeId: Schema.String,
  ignored: Schema.optional(Schema.Boolean),
  role: Schema.optional(AxValueSchema),
  name: Schema.optional(AxValueSchema),
  value: Schema.optional(AxValueSchema),
  properties: Schema.optional(
    Schema.Array(Schema.Struct({ name: Schema.String, value: AxValueSchema })),
  ),
  childIds: Schema.optional(Schema.Array(Schema.String)),
  parentId: Schema.optional(Schema.String),
  backendDOMNodeId: Schema.optional(Schema.Number),
});
type AxNode = typeof AxNodeSchema.Type;
const decodeTree = Schema.decodeUnknownOption(
  Schema.Struct({ nodes: Schema.Array(AxNodeSchema) }),
);

const HOLDERS = new Set(["generic", "none", "presentation", "LineBreak"]);
const TEXT = new Set(["StaticText", "InlineTextBox"]);
const STATES = new Set([
  "focused",
  "disabled",
  "checked",
  "pressed",
  "selected",
  "expanded",
  "level",
]);

const MAX_LINES = 1500;

const text = (value: AxValue | undefined) =>
  typeof value?.value === "string" || typeof value?.value === "number"
    ? String(value.value).trim()
    : "";

const quoted = (value: string) =>
  JSON.stringify(value.length > 120 ? `${value.slice(0, 119)}…` : value);

export function axOutline(answer: unknown): string {
  const nodes = Option.match(decodeTree(answer), {
    onNone: () => [],
    onSome: (tree) => tree.nodes,
  });
  const byId = new Map(nodes.map((node) => [node.nodeId, node]));
  const root = nodes.find(
    (node) => node.parentId === undefined || !byId.has(node.parentId),
  );
  const lines: string[] = [];

  // heldBy is the nearest shown ancestor name, used to skip redundant child
  // text.
  const walk = (node: AxNode, depth: number, heldBy: string) => {
    if (lines.length > MAX_LINES) return;
    const role = text(node.role);
    const name = text(node.name);
    const children = (node.childIds ?? []).flatMap((id) => {
      const child = byId.get(id);
      return child === undefined ? [] : [child];
    });
    const shows =
      node.ignored !== true &&
      role !== "" &&
      role !== "RootWebArea" &&
      !HOLDERS.has(role) &&
      !(TEXT.has(role) && (name === "" || heldBy.includes(name)));
    if (shows) {
      if (role === "InlineTextBox") return;
      if (role === "StaticText") {
        lines.push(`${"  ".repeat(depth)}- text ${quoted(name)}`);
        return;
      }
      const parts = [`${"  ".repeat(depth)}- ${role}`];
      if (name !== "") parts.push(quoted(name));
      if (node.backendDOMNodeId !== undefined) {
        parts.push(`[ref=${node.backendDOMNodeId}]`);
      }
      const value = text(node.value);
      if (value !== "") parts.push(`value=${quoted(value)}`);
      for (const property of node.properties ?? []) {
        if (!STATES.has(property.name)) continue;
        const state = property.value.value;
        if (state === false || state === "false") continue;
        parts.push(
          state === true || state === "true"
            ? property.name
            : `${property.name}=${String(state)}`,
        );
      }
      lines.push(parts.join(" "));
    }
    for (const child of children) {
      walk(child, shows ? depth + 1 : depth, shows ? name : heldBy);
    }
  };

  if (root !== undefined) walk(root, 0, "");
  if (lines.length > MAX_LINES) {
    lines.length = MAX_LINES;
    lines.push("… (cut: scroll or open a part of the page, then look again)");
  }
  return lines.join("\n");
}
