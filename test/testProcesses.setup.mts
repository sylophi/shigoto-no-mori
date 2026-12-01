import { afterAll, beforeEach, onTestFinished } from "vitest";
import { caseScope, endAll, endsWithRun } from "./testProcesses.mts";

beforeEach(() => {
  // onTestFinished still runs when an earlier afterEach throws.
  onTestFinished(caseScope());
});
afterAll(endAll);
endsWithRun();
// vitest makes process.exit throw, so signal ourselves when the parent
// disconnects.
process.once("disconnect", () => process.kill(process.pid, "SIGTERM"));
