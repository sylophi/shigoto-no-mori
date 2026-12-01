// The two are the same on the stack's top.
export type StackReach = "upTo" | "stack";

// "armed": auto-merge is on already (here or on github.com), so the button
// calls it off.
export type MergeBoxMode = "merge" | "arm" | "armed";

export const STACK_REACH_OPTIONS: readonly {
  value: StackReach;
  label: string;
  tip: string;
}[] = [
  {
    value: "upTo",
    label: "Up to here",
    tip: "Merge from the bottom of the stack up to this pull request",
  },
  {
    value: "stack",
    label: "Whole stack",
    tip: "Merge every open pull request in the stack",
  },
];
