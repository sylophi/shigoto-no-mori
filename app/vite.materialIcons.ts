import {
  copyFileSync,
  createReadStream,
  mkdirSync,
  readdirSync,
} from "node:fs";
import { basename, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { Connect, Plugin } from "vite";

const iconsDir = fileURLToPath(
  new URL("node_modules/material-icon-theme/icons", import.meta.url),
);

function iconFiles(): Map<string, string> {
  const svgs = readdirSync(iconsDir).filter((name) => name.endsWith(".svg"));
  const files = new Map(svgs.map((name) => [name, join(iconsDir, name)]));
  // Some manifest icons only exist as <name>.clone.svg in the package.
  for (const name of svgs) {
    if (!name.endsWith(".clone.svg")) continue;
    const bare = `${name.slice(0, -".clone.svg".length)}.svg`;
    if (!files.has(bare)) files.set(bare, join(iconsDir, name));
  }
  return files;
}

export function serveMaterialIcons(middlewares: Connect.Server): void {
  const files = iconFiles();
  middlewares.use("/material-icons", (req, res, next) => {
    const [path = ""] = (req.url ?? "").split("?");
    const file = files.get(basename(path));
    if (file === undefined) {
      next();
      return;
    }
    res.setHeader("Content-Type", "image/svg+xml");
    createReadStream(file).pipe(res);
  });
}

export function writeMaterialIcons(outDir: string): void {
  const dir = join(outDir, "material-icons");
  mkdirSync(dir, { recursive: true });
  for (const [name, file] of iconFiles()) copyFileSync(file, join(dir, name));
}

export function materialIcons(): Plugin {
  let outDir = "";
  let building = false;
  return {
    name: "sm-material-icons",
    configResolved(config) {
      outDir = resolve(config.root, config.build.outDir);
      building = config.command === "build";
    },
    configureServer(server) {
      serveMaterialIcons(server.middlewares);
    },
    // A dev server's close calls this too, and has no output to fill.
    closeBundle() {
      if (building) writeMaterialIcons(outDir);
    },
  };
}
