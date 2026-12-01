// Null once a window went past it, and on a client with no host of its own.
// Undefined while it is read.
import { migrationContract } from "@shigomori/contracts/modules/migration";
import type { MigrationProgress } from "@shigomori/contracts/schemas/migration";
import * as Atom from "effect/reactivity/Atom";
import { useHasLocalHost } from "@/lib/localHost";
import { clientAtoms, shellState } from "@/lib/runtime/atoms";
import { useView } from "@/lib/runtime/viewHooks";

// A refusal is not asked again this window, as the shell answering at all
// is the window's premise.
const migrationAtom = Atom.keepAlive(
  clientAtoms.atom(
    shellState((api) => ({
      read: api.migration.read(),
      push: api.pushes(migrationContract, "changed"),
    })),
  ),
);

export function useMigration(): MigrationProgress | null | undefined {
  const hasLocalHost = useHasLocalHost();
  const { data } = useView(hasLocalHost ? migrationAtom : null);
  return hasLocalHost ? data : null;
}
