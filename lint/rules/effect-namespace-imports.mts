import type { Rule } from "../types.mts";

export default {
  meta: {
    docs: {
      description:
        'Require `import * as X from "effect/X"` for Effect modules.',
    },
  },
  create(context) {
    return {
      ImportDeclaration(node) {
        const source = node.source.value;
        if (source === "effect") {
          context.report({
            node,
            message:
              'Import Effect modules from their subpath as a namespace: `import * as Effect from "effect/Effect"`, not from "effect".',
          });
          return;
        }
        if (!source.startsWith("effect/")) {
          return;
        }
        if (node.importKind === "type") return;
        const named = node.specifiers.some(
          (specifier) =>
            specifier.type === "ImportDefaultSpecifier" ||
            (specifier.type === "ImportSpecifier" &&
              specifier.importKind !== "type"),
        );
        if (named) {
          const module = source.slice(source.lastIndexOf("/") + 1);
          context.report({
            node,
            message: `Import "${source}" as a namespace: \`import * as ${module} from "${source}"\`.`,
          });
        }
      },
    };
  },
} satisfies Rule;
