// An entry stays as stored, so fields this build doesn't model survive an edit.
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { isAbsolute, relative } from "node:path";
import { canonicalPath } from "@shigomori/engine/canonicalPath";
import { isSameOrInside } from "@shigomori/contracts/projectPaths";
import { isSafeRelPath } from "@shigomori/contracts/predicates/relPath";
import * as Config from "@shigomori/engine/Config";
import type { ConfigDoc } from "@shigomori/engine/configDoc";
import type * as Registry from "@shigomori/engine/Registry";
import * as Worktrees from "@shigomori/engine/Worktrees";
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import * as Argument from "effect/cli/Argument";
import * as Command from "effect/cli/Command";
import * as Flag from "effect/cli/Flag";
import { UsageError } from "../errors.ts";
import { note, out, Output, renderTable, styles } from "../output.ts";
import { document, type Settings, suffix, usage } from "./config.ts";

class NoSuchEntry extends Schema.TaggedError<NoSuchEntry>()("NoSuchEntry", {
  problem: Schema.String,
}) {
  override get message(): string {
    return this.problem;
  }
}

const text = (value: unknown) => (typeof value === "string" ? value : "");

const entries = (doc: ConfigDoc | null, key: string) => {
  const list = doc?.[key];
  return Array.isArray(list) ? (list as ReadonlyArray<unknown>) : [];
};

// One transaction: a verb decides from the list `change` is handed, never from
// an earlier read.
const rewrite = (
  settings: Settings,
  key: string,
  change: (list: ReadonlyArray<unknown>) => ReadonlyArray<unknown>,
) =>
  Effect.flatMap(Config.Config, (config) =>
    config.change(settings.scope, (doc) => {
      const list = entries(doc, key);
      const next = change(list);
      // A refusing verb hands the list back unchanged, and nothing is written.
      if (next === list) return null;
      const { [key]: _, ...rest } = doc;
      return next.length === 0 ? rest : { ...rest, [key]: next };
    }),
  );

const report = (settings: Settings, fields: object, line: string) =>
  Effect.flatMap(Effect.service(Output), ({ json, stdoutColor }) =>
    json ? document(settings, fields) : out(styles(stdoutColor).green(line)),
  );

const launcherMatches = (list: ReadonlyArray<unknown>, ref: string) => {
  const wanted = ref.toLowerCase();
  const byLabel: number[] = [];
  for (const [index, entry] of list.entries()) {
    if (!Predicate.isReadonlyObject(entry)) continue;
    const id = text(entry["id"]).toLowerCase();
    if (id !== "" && (id === wanted || `custom:${id}` === wanted)) {
      return [index];
    }
    if (text(entry["label"]).toLowerCase() === wanted) byLabel.push(index);
  }
  return byLabel;
};

export const launcherVerb = <E, R>(resolve: Effect.Effect<Settings, E, R>) =>
  Command.make(
    "launcher",
    { args: Argument.String("args").pipe(Argument.variadic()) },
    ({ args }) =>
      Effect.gen(function* () {
        const settings = yield* resolve;
        const config = yield* Config.Config;
        const [verb = "list", ...rest] = args;
        switch (verb) {
          case "list": {
            const list = entries(
              yield* config.read(settings.scope),
              "launchers",
            );
            const { json, stdoutColor } = yield* Effect.service(Output);
            if (json) return yield* document(settings, { launchers: list });
            if (list.length === 0) {
              return yield* note("No custom launchers configured.");
            }
            const { dim } = styles(stdoutColor);
            return yield* out(
              renderTable(
                ["LABEL", "COMMAND", "ID"],
                list
                  .filter(Predicate.isReadonlyObject)
                  .map((entry) => [
                    text(entry["label"]),
                    text(entry["command"]),
                    dim(text(entry["id"])),
                  ]),
                stdoutColor,
              ),
            );
          }
          case "add": {
            const [label, command] = rest;
            if (
              rest.length !== 2 ||
              label === undefined ||
              command === undefined
            ) {
              return yield* usage(settings, "launcher add <label> <command>");
            }
            if (label === "" || command === "") {
              return yield* new UsageError({
                problem: "Label and command can't be empty.",
              });
            }
            const launcher = { id: randomUUID(), label, command };
            yield* rewrite(settings, "launchers", (list) => [
              ...list,
              launcher,
            ]);
            return yield* report(
              settings,
              { launcher },
              `added launcher ${label}${suffix(settings)}`,
            );
          }
          case "rm":
          case "remove": {
            const [ref] = rest;
            if (rest.length !== 1 || ref === undefined) {
              return yield* usage(settings, "launcher rm <label-or-id>");
            }
            // Matched in the write's own read, so an edit landing in between
            // can't shift what goes.
            let outcome:
              | { readonly removed: unknown }
              | { readonly problem: string } = {
              problem: "",
            };
            yield* rewrite(settings, "launchers", (list) => {
              const matches = launcherMatches(list, ref);
              const [index] = matches;
              if (index === undefined) {
                outcome = {
                  problem: `No launcher matches ${JSON.stringify(ref)}.${suffix(settings)}`,
                };
                return list;
              }
              if (matches.length > 1) {
                const ids = matches.map((at) => {
                  const entry = list[at];
                  const id = Predicate.isReadonlyObject(entry)
                    ? text(entry["id"])
                    : "";
                  return id === "" ? "(no id, use `edit`)" : id;
                });
                outcome = {
                  problem: `${matches.length} launchers are labeled ${JSON.stringify(ref)}. Remove by id: ${ids.join(", ")}.`,
                };
                return list;
              }
              outcome = { removed: list[index] };
              return list.filter((_, at) => at !== index);
            });
            if ("problem" in outcome) {
              return yield* new NoSuchEntry({ problem: outcome.problem });
            }
            const { removed } = outcome;
            return yield* report(
              settings,
              { removed },
              `removed launcher ${Predicate.isReadonlyObject(removed) ? text(removed["label"]) : ""}${suffix(settings)}`,
            );
          }
          default:
            return yield* usage(
              settings,
              "launcher [add <label> <command> | rm <label-or-id>]",
            );
        }
      }),
  ).pipe(Command.withAlias("launchers"));

const outsideRoot = () =>
  new UsageError({
    problem: "Carry-over paths must stay within the project root.",
  });

// One spelling per entry. An absolute path is read from the deepest checkout
// that holds it, since one can sit inside another.
const carryOverPath = (project: Registry.ListedProject, raw: string) =>
  Effect.gen(function* () {
    let path = canonicalPath(raw.trim());
    if (isAbsolute(path)) {
      const [root] = (yield* (yield* Worktrees.Worktrees).identities(project))
        .map((checkout) => checkout.path)
        .filter((checkout) => isSameOrInside(path, checkout))
        .toSorted((a, b) => b.length - a.length);
      if (root === undefined) {
        return yield* new UsageError({
          problem: `${path} is outside the project (${project.path}).`,
        });
      }
      path = relative(root, path);
    }
    if (!isSafeRelPath(path)) return yield* outsideRoot();
    const kept = path
      .split(/[/\\]/)
      .filter((part) => part !== "" && part !== ".");
    if (kept.length === 0) return yield* outsideRoot();
    return kept.join("/");
  });

const same =
  (path: string) =>
  (entry: unknown): entry is Readonly<Record<string, unknown>> =>
    Predicate.isReadonlyObject(entry) && entry["path"] === path;

export const carryOverVerb = <E, R>(
  resolve: Effect.Effect<
    { readonly settings: Settings; readonly project: Registry.ListedProject },
    E,
    R
  >,
) =>
  Command.make(
    "carryover",
    {
      args: Argument.String("args").pipe(Argument.variadic()),
      copy: Flag.Boolean("copy").pipe(Flag.withDefault(false)),
      symlink: Flag.Boolean("symlink").pipe(Flag.withDefault(false)),
    },
    (input) =>
      Effect.gen(function* () {
        const { settings, project } = yield* resolve;
        const config = yield* Config.Config;
        const [verb = "list", ...rest] = input.args;
        switch (verb) {
          case "list": {
            const list = entries(
              yield* config.read(settings.scope),
              "carryOver",
            );
            const { json, stdoutColor } = yield* Effect.service(Output);
            if (json) return yield* document(settings, { carryOver: list });
            if (list.length === 0) {
              return yield* note(`No carry-over entries for ${project.name}.`);
            }
            return yield* out(
              renderTable(
                ["PATH", "MODE"],
                list
                  .filter(Predicate.isReadonlyObject)
                  .map((entry) => [text(entry["path"]), text(entry["mode"])]),
                stdoutColor,
              ),
            );
          }
          case "add": {
            const [raw] = rest;
            if (rest.length !== 1 || raw === undefined) {
              return yield* usage(
                settings,
                "carryover add <path> [--copy|--symlink]",
              );
            }
            if (input.copy && input.symlink) {
              return yield* new UsageError({
                problem: "Pick one of --copy and --symlink.",
              });
            }
            const mode = input.copy ? "copy" : "symlink";
            const path = yield* carryOverPath(project, raw);
            // Any checkout can be the source, so only none having it is worth a
            // word.
            const { rows } = yield* (yield* Worktrees.Worktrees).list([
              project,
            ]);
            const sources = [project.path, ...rows.map((row) => row.path)];
            if (!sources.some((source) => existsSync(`${source}/${path}`))) {
              yield* note(
                `warning: ${path} doesn't currently exist in the primary checkout or any worktree`,
              );
            }
            let updated = false;
            yield* rewrite(settings, "carryOver", (all) => {
              updated = all.some(same(path));
              return updated
                ? all.map((entry) =>
                    same(path)(entry) ? { ...entry, mode } : entry,
                  )
                : [...all, { path, mode }];
            });
            return yield* report(
              settings,
              { entry: { path, mode } },
              `${updated ? "updated" : "added"} carry-over ${path} (${mode})${suffix(settings)}`,
            );
          }
          case "rm":
          case "remove": {
            const [raw] = rest;
            if (rest.length !== 1 || raw === undefined) {
              return yield* usage(settings, "carryover rm <path>");
            }
            const path = yield* carryOverPath(project, raw);
            let held = false;
            yield* rewrite(settings, "carryOver", (all) => {
              held = all.some(same(path));
              return held ? all.filter((entry) => !same(path)(entry)) : all;
            });
            if (!held) {
              return yield* new NoSuchEntry({
                problem: `No carry-over entry for ${JSON.stringify(path)}.${suffix(settings)}`,
              });
            }
            return yield* report(
              settings,
              { removed: path },
              `removed carry-over ${path}${suffix(settings)}`,
            );
          }
          default:
            return yield* usage(
              settings,
              "carryover [add <path> [--copy|--symlink] | rm <path>]",
            );
        }
      }),
  ).pipe(Command.withAlias("carry-over"));
