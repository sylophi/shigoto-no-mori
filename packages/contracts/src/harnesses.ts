export const KNOWN_HARNESS_IDS = ["claude", "codex"] as const;
export type KnownHarness = (typeof KNOWN_HARNESS_IDS)[number];

const KNOWN: Record<KnownHarness, string> = {
  claude: "Claude Code",
  codex: "Codex",
};

export const knownHarness = (id: KnownHarness) => ({ id, label: KNOWN[id] });

export const isKnownHarness = (harness: string): harness is KnownHarness =>
  Object.hasOwn(KNOWN, harness);

export const harnessLabel = (harness: string): string =>
  isKnownHarness(harness) ? KNOWN[harness] : harness;
