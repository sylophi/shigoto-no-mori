// Normalizes argv into the strict form effect/cli expects: interleaved flags,
// --no-<flag>, and booleans emitted as --name=true/false so following
// positionals are not consumed as values.
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";
import type * as Command from "effect/cli/Command";
import * as Param from "effect/cli/Param";
import { unknownCommand, UsageError } from "./errors.ts";
import { Output } from "./output.ts";

type Flag = {
  readonly name: string;
  readonly aliases: ReadonlyArray<string>;
  readonly valued: boolean;
  readonly list: boolean;
};

const flagOf = (param: Param.Any, list = false): Flag => {
  if (Param.isSingle(param)) {
    return {
      name: param.name,
      aliases: param.aliases,
      valued: !Predicate.isTagged(param.primitiveType, "Boolean"),
      list,
    };
  }
  if (!("param" in param) || !Param.isParam(param.param)) {
    throw new Error("effect/cli has a flag that wraps none");
  }
  return flagOf(param.param, list || Predicate.isTagged(param, "Variadic"));
};

// effect/cli does not expose declared flags publicly, so read them from
// internal fields.
const declared = (
  command: Command.Command.Any,
  field: "config" | "contextConfig",
): ReadonlyArray<Param.Any> => {
  const config: unknown = Reflect.get(command, field);
  if (
    Predicate.hasProperty(config, "flags") &&
    Array.isArray(config.flags) &&
    config.flags.every(Param.isParam)
  ) {
    return config.flags;
  }
  throw new Error(`effect/cli no longer exposes ${command.name}'s flags`);
};

type Flags = ReadonlyMap<string, Flag>;

const index = (params: ReadonlyArray<Param.Any>, into: Map<string, Flag>) => {
  for (const flag of params.map((param) => flagOf(param))) {
    for (const name of [flag.name, ...flag.aliases]) into.set(name, flag);
  }
  return into;
};

const flagsOf = (chain: ReadonlyArray<Command.Command.Any>): Flags =>
  chain.reduce(
    (into, command, i) =>
      index(
        [
          ...(i === chain.length - 1 ? declared(command, "config") : []),
          ...declared(command, "contextConfig"),
        ],
        into,
      ),
    new Map<string, Flag>(),
  );

const namespaceFlags = (chain: ReadonlyArray<Command.Command.Any>): Flags => {
  const into = new Map(flagsOf(chain));
  const under = (command: Command.Command.Any): void => {
    for (const { commands } of command.subcommands) {
      for (const each of commands) {
        index(
          [...declared(each, "config"), ...declared(each, "contextConfig")],
          into,
        );
        under(each);
      }
    }
  };
  under(chain[chain.length - 1] as Command.Command.Any);
  return into;
};

const FLAGS_FIRST = new Set(["config", "projects config", "devices"]);

const subcommand = (command: Command.Command.Any, word: string) =>
  command.subcommands
    .flatMap(({ commands }) => commands)
    .find(({ name, alias }) => name === word || alias === word);

const isFlag = (arg: string) => arg.startsWith("-") && arg !== "-";

const split = (arg: string) => {
  const name = arg.replace(/^-+/, "");
  const eq = name.indexOf("=");
  return eq === -1
    ? { name, inline: undefined }
    : { name: name.slice(0, eq), inline: name.slice(eq + 1) };
};

export const splitAtDashes = (args: ReadonlyArray<string>) => {
  const end = args.indexOf("--");
  return end === -1
    ? { own: args, past: undefined }
    : { own: args.slice(0, end), past: args.slice(end + 1) };
};

const refuse = (problem: string) => Effect.fail(new UsageError({ problem }));

const parse = (tokens: ReadonlyArray<string>, flags: Flags) =>
  Effect.suspend(() => {
    const values = new Map<string, string[] | boolean>();
    const positionals: string[] = [];
    let first = -1;
    for (let i = 0; i < tokens.length; i++) {
      const arg = tokens[i] as string;
      if (!isFlag(arg)) {
        if (first === -1) first = i;
        positionals.push(arg);
        continue;
      }
      const { name, inline } = split(arg);
      const negated = !flags.has(name) && name.startsWith("no-");
      const flag = flags.get(negated ? name.slice(3) : name);
      if (flag === undefined || (negated && flag.valued)) {
        return refuse(`Unknown option ${JSON.stringify(arg)}.`);
      }
      if (!flag.valued) {
        if (inline !== undefined) {
          return refuse(`Option ${JSON.stringify(arg)} takes no value.`);
        }
        values.set(flag.name, !negated);
        continue;
      }
      let value = inline;
      if (value === undefined) {
        i++;
        if (i >= tokens.length) {
          return refuse(`Option ${JSON.stringify(arg)} requires a value.`);
        }
        value = tokens[i] as string;
      }
      const held = values.get(flag.name);
      values.set(
        flag.name,
        flag.list && Array.isArray(held) ? [...held, value] : [value],
      );
    }
    return Effect.succeed({ values, positionals, first });
  });

export const commandLine = (
  root: Command.Command.Any,
  args: ReadonlyArray<string>,
) =>
  Effect.gen(function* () {
    const { binaryName } = yield* Effect.service(Output);
    const line = splitAtDashes(args);
    const tokens = [...line.own];

    const chain = [root];
    const path: string[] = [];
    for (;;) {
      const level = chain[chain.length - 1] as Command.Command.Any;
      if (level.subcommands.length === 0) break;
      let at = 0;
      if (FLAGS_FIRST.has(path.join(" "))) {
        at = (yield* parse(tokens, namespaceFlags(chain))).first;
        if (at === -1) break;
      }
      const word = tokens[at];
      if (word === undefined) break;
      const next = subcommand(level, word);
      if (next === undefined) {
        return yield* refuse(unknownCommand(path, word, binaryName));
      }
      chain.push(next);
      path.push(next.name);
      tokens.splice(at, 1);
    }

    const { values, positionals } = yield* parse(tokens, flagsOf(chain));
    positionals.push(...(line.past ?? []));
    const flagArgs = [...values].flatMap(([name, value]) =>
      typeof value === "boolean"
        ? [`--${name}=${value}`]
        : value.map((each) => `--${name}=${each}`),
    );
    return [
      ...path,
      ...flagArgs,
      ...(positionals.some(isFlag) ? ["--", ...positionals] : positionals),
    ];
  });
