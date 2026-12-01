import type { ReactNode } from "react";
import { WorkerPoolContext } from "@pierre/diffs/react";
import { getOrCreateWorkerPoolSingleton } from "@pierre/diffs/worker";
// oxlint-disable-next-line import/default -- vite's ?worker import is the worker's constructor
import HighlightWorker from "@pierre/diffs/worker/worker.js?worker";
import { CODE_THEME } from "@shigomori/ui/views/diff/codeTheme.ts";

// Kept from the first diff page on: pierre's own provider ends the pool with
// the last page, and a new pool colors nothing until its workers are up.
const pool = () =>
  getOrCreateWorkerPoolSingleton({
    poolOptions: {
      workerFactory: () => new HighlightWorker(),
      poolSize: 2,
    },
    highlighterOptions: { theme: CODE_THEME.theme },
  });

export function HighlightWorkers({ children }: { children: ReactNode }) {
  return <WorkerPoolContext value={pool()}>{children}</WorkerPoolContext>;
}
