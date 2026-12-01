// The app strips the update stand-ins and the debug port from its own
// environment as it starts, so a relaunch passes them by name or a test build
// would come back on the real feeds. A data dir the environment chose goes too.
export const RELAUNCH_ENV = {
  dataDir: "SHIGOMORI_DATA_DIR",
  feedUrl: "SHIGOMORI_UPDATE_FEED_URL",
  releasesUrl: "SHIGOMORI_UPDATE_RELEASES_URL",
  debugPort: "SHIGOMORI_DEBUG_PORT",
} as const;

export type Relaunched = {
  readonly [K in keyof typeof RELAUNCH_ENV]?: string | undefined;
};

export const relaunchEnvVars = (carried: Relaunched): Record<string, string> =>
  Object.fromEntries(
    (Object.keys(RELAUNCH_ENV) as (keyof typeof RELAUNCH_ENV)[]).flatMap(
      (key) => {
        const value = carried[key];
        return value ? [[RELAUNCH_ENV[key], value]] : [];
      },
    ),
  );

export const openEnvArgs = (carried: Relaunched): string[] =>
  Object.entries(relaunchEnvVars(carried)).flatMap(([name, value]) => [
    "--env",
    `${name}=${value}`,
  ]);
