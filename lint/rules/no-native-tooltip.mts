import type { Node, Rule } from "../types.mts";

type JsxName = Node<"JSXOpeningElement">["name"];

// Lowercase tags and namespaced primitives pass title to the DOM. Custom
// components may have their own title prop.
function isDomElement(name: JsxName): boolean {
  if (name.type === "JSXIdentifier") return /^[a-z]/.test(name.name);
  return name.type === "JSXMemberExpression";
}

const message =
  "The browser's tooltip ignores the app's look. Wrap the element in SimpleTooltip (primitives/tooltip.tsx) instead.";

export default {
  meta: {
    docs: {
      description:
        "Disallow the browser's tooltip (`title` on a DOM element, SVG `<title>`).",
    },
  },
  create(context) {
    return {
      JSXOpeningElement(node) {
        const { name } = node;
        if (name.type === "JSXIdentifier" && name.name === "title") {
          context.report({ node, message });
          return;
        }
        if (!isDomElement(name)) return;
        for (const attribute of node.attributes) {
          if (
            attribute.type === "JSXAttribute" &&
            attribute.name.type === "JSXIdentifier" &&
            attribute.name.name === "title"
          ) {
            context.report({ node: attribute, message });
          }
        }
      },
    };
  },
} satisfies Rule;
