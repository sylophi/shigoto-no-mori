import type { Rule } from "../types.mts";

const message =
  "A hover that only moves the text between greys barely shows in light palettes. Give the control a hover fill (hover:bg-accent, or hover:bg-accent/60 on a row), or use Button's ghost variant (primitives/button.tsx).";

// Matched against the attribute's source, so a className built with cn() or
// a conditional is covered too. A class starts after a quote, a space or a
// variant's colon.
const greyHover = /(^|[\s"'`:])hover:text-(muted-)?foreground\b/;
const fillHover = /(^|[\s"'`:])hover:(bg|border)-/;
// Underlined text is a link in running prose, not a control, and a group
// hands its hover to children this rule can't see.
const exempt = /(^|[\s"'`:])(underline|group(\/[\w-]+)?)(?=[\s"'`]|$)/;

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
          const source = context.sourceCode.getText(attribute.value);
          if (
            greyHover.test(source) &&
            !fillHover.test(source) &&
            !exempt.test(source)
          ) {
            context.report({ node: attribute, message });
          }
        }
      },
    };
  },
} satisfies Rule;
