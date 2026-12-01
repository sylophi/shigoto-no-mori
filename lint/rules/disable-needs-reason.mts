import type { Rule } from "../types.mts";

const LINT = /^\s*(?:oxlint|eslint)-disable(?:-next-line|-line)?\b(.*)$/s;
const TYPESCRIPT = /^\s*\/?\s*@ts-(?:expect-error|ignore|nocheck)\b(.*)$/s;

function problem(comment: string): string | null {
  const lint = LINT.exec(comment);
  if (lint) {
    return /--\s*\S/.test(lint[1] ?? "")
      ? null
      : "A disable comment needs a reason: `-- <why this exception is sound>`.";
  }
  const typescript = TYPESCRIPT.exec(comment);
  if (typescript) {
    return /[\p{L}\p{N}]/u.test(typescript[1] ?? "")
      ? null
      : "A TypeScript suppression needs a reason after the directive: `// @ts-expect-error <why>`.";
  }
  return null;
}

export default {
  meta: {
    docs: {
      description:
        "Require a reason on every lint or TypeScript diagnostic suppression.",
    },
  },
  create(context) {
    return {
      Program() {
        for (const comment of context.sourceCode.getAllComments()) {
          const message = problem(comment.value);
          if (message !== null) context.report({ loc: comment.loc, message });
        }
      },
    };
  },
} satisfies Rule;
