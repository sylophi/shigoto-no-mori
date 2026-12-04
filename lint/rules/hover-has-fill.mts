import type { Rule } from "../types.mts";

const message =
  "A hover that only moves the text between greys barely shows in light palettes. Give the control a hover fill (hover:bg-accent, or hover:bg-accent/60 on a row), or use Button's ghost variant (primitives/button.tsx).";

const grey = /^text-(muted-)?foreground\b/;

// The class names are read off the attribute's source, so a className built
// with cn() or a conditional is covered too.
function utilities(source: string): { hover: string[]; rest: string[] } {
  const hover: string[] = [];
  const rest: string[] = [];
  for (const token of source.split(/[\s"'`,(){}]+/)) {
    const parts = token.split(":");
    const utility = parts.at(-1) ?? "";
    (parts.slice(0, -1).includes("hover") ? hover : rest).push(utility);
  }
  return { hover, rest };
}

export default {
  meta: {
    docs: {
      description:
        "Require a hover fill on a bare button or link whose hover moves its text between greys.",
    },
  },
  create(context) {
    return {
      JSXOpeningElement(node) {
        const { name } = node;
        if (
          name.type !== "JSXIdentifier" ||
          (name.name !== "button" && name.name !== "a")
        ) {
          return;
        }
        for (const attribute of node.attributes) {
          if (
            attribute.type !== "JSXAttribute" ||
            attribute.name.type !== "JSXIdentifier" ||
            attribute.name.name !== "className" ||
            !attribute.value
          ) {
            continue;
          }
          const { hover, rest } = utilities(
            context.sourceCode.getText(attribute.value),
          );
          // Underlined text is a link in running prose, not a control, and a
          // group hands its hover to children this rule can't see.
          if (
            [...rest, ...hover].includes("underline") ||
            rest.some((u) => /^group(\/|$)/.test(u))
          ) {
            return;
          }
          if (
            hover.some((u) => grey.test(u)) &&
            !hover.some((u) => u.startsWith("bg-") || u.startsWith("border-"))
          ) {
            context.report({ node: attribute, message });
          }
        }
      },
    };
  },
} satisfies Rule;
