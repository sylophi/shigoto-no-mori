import type { CliStatus } from "@shigomori/contracts/modules/cli";
import type * as HostFacts from "@host/lib/HostFacts";

export type Facts = HostFacts.HostFacts["Service"];

export type CliPlacement = {
  readonly status: (facts: Facts) => Promise<CliStatus>;
  readonly install: (facts: Facts, force: boolean) => Promise<CliStatus>;
  readonly remove: (facts: Facts) => Promise<void>;
  readonly repair: (facts: Facts) => Promise<void>;
};
