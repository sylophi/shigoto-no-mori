// The binary finds the filesystem helper beside itself, as the app's
// Resources ship them, so the build gets a copy of dist-nativefs/'s.
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { programFile } from "@shigomori/engine/executables";
import { buildFlavor } from "../shared/packaging/buildFlavor.mts";
import { CLI_DIST_DIR, cliBinaryName } from "../shared/packaging/cliDist.mts";
import {
  NATIVEFS_BINARY_NAME,
  NATIVEFS_DIST_DIR,
} from "../shared/packaging/goHelpersDist.mts";
import { appRoot, repoRoot } from "./lib/appRoot.mts";

const flavor = process.argv.includes("--dev")
  ? "dev"
  : buildFlavor(process.env);

const version =
  flavor === "dev"
    ? "dev"
    : JSON.parse(readFileSync(join(appRoot, "package.json"), "utf8")).version;

const archAt = process.argv.indexOf("--arch");
const arch = archAt >= 0 ? process.argv[archAt + 1] : undefined;

const outdir = join(appRoot, CLI_DIST_DIR);
// Bun names a Windows binary .exe whatever it is asked for.
const outfile = join(outdir, programFile(cliBinaryName(flavor)));

execFileSync(
  "node",
  [
    "build.mts",
    outfile,
    `--flavor=${flavor}`,
    `--version=${version}`,
    ...(arch === undefined ? [] : [`--arch=${arch}`]),
  ],
  { cwd: join(repoRoot, "packages", "cli"), stdio: "inherit" },
);

const helper = programFile(NATIVEFS_BINARY_NAME);
const nativefs = join(appRoot, NATIVEFS_DIST_DIR, helper);
if (existsSync(nativefs)) copyFileSync(nativefs, join(outdir, helper));
console.log(`built ${outfile} (version ${version})`);
