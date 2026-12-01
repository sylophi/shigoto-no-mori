import type { HostFacts } from "@shared/hostFacts";

let given: HostFacts | undefined;

export function setHostFacts(facts: HostFacts): void {
  given = facts;
}

export function hostFacts(): HostFacts {
  if (given === undefined) {
    throw new Error("the host was started without facts");
  }
  return given;
}
