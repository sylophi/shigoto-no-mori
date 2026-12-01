// The provider is made per read: the packaged app rebuilds its
// environment from the login shell after the first reads.
import * as Config from "effect/Config";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

export const envSetting = (name: string): string | undefined =>
  Option.getOrUndefined(
    Effect.runSync(
      Config.String(name).pipe(Config.option).parse(ConfigProvider.fromEnv()),
    ),
  );
