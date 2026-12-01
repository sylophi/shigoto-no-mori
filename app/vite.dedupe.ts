// Prevent duplicate React, Base UI, and Effect instances across workspace
// packages.
import app from "./package.json" with { type: "json" };
import ui from "../packages/ui/package.json" with { type: "json" };

export const dedupe = [
  "effect",
  ...Object.keys(ui.dependencies).filter((name) => name in app.dependencies),
];
