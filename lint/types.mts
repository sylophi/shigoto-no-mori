// oxlint only exports RuleTester, so derive Rule and Node types from it.
import type { RuleTester } from "oxlint/plugins-dev";

export type Rule = Extract<
  Parameters<RuleTester["run"]>[1],
  { create: (...args: never[]) => unknown }
>;
type Visitor = ReturnType<Rule["create"]>;
export type Node<K extends keyof Visitor> = Parameters<
  NonNullable<Visitor[K]>
>[0];
