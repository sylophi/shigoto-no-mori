// Handed over once by the shell at start. The host asks Electron nothing.
import * as Context from "effect/Context";
import type { HostFacts as Facts } from "@shared/hostFacts";

export class HostFacts extends Context.Service<HostFacts, Facts>()(
  "sm/host/HostFacts",
) {}
