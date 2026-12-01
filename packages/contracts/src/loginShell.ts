// $SHELL first in the user's own environment. In one a launcher handed over
// (the packaged app's before the launch rebuild) $SHELL is the launcher's, so
// the account's entry comes first.
import * as Effect from "effect/Effect";

export const loginShellOf = <E, R>(input: {
  readonly environment: "own" | "launcher";
  readonly shellVar: string;
  readonly account: Effect.Effect<string, E, R>;
}): Effect.Effect<string, E, R> => {
  const fromVar = Effect.succeed(input.shellVar);
  const [first, then] =
    input.environment === "own"
      ? [fromVar, input.account]
      : [input.account, fromVar];
  return Effect.filterOrElse(
    first,
    (shell) => shell !== "",
    () => then,
  );
};
