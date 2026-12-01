import assert from "node:assert/strict";
import { it } from "vitest";
import { isManagedPath } from "../src/worktreeLayout.ts";

it("holds a worktree managed by its parent, not a prefix", () => {
  const bases = ["/", "/Users/me/.sm/wt/repo/"];
  assert.ok(isManagedPath("/Users/me/.sm/wt/repo/otter/", bases));
  assert.ok(!isManagedPath("/Users/me/.sm/wt/repo/otter/deep", bases));
  assert.ok(!isManagedPath("relative", bases));
});
