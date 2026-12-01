import * as Schema from "effect/Schema";
import { isFlavor } from "@shigomori/engine/flavor";

export const HostFactsSchema = Schema.Struct({
  packaged: Schema.Boolean,
  // Where a dev build's dist folders are, and Resources/ in a packaged one.
  appPath: Schema.String,
  resourcesPath: Schema.String,
  appVersion: Schema.String,
  // Where the host keeps the files a crash must not orphan (cloudflared.pid).
  userDataPath: Schema.String,
  logsPath: Schema.String,
  // Admitted by the loopback.
  rendererOrigin: Schema.String,
  flavor: Schema.String.check(Schema.makeFilter(isFlavor)),
});

export const HOST_FACTS_FLAG = "--sm-host-facts=";

export type HostFacts = typeof HostFactsSchema.Type;
