import { afterAll, beforeAll } from "vitest";
import { disposeHost, startHost } from "./hostRuntime.mts";

beforeAll(startHost);
afterAll(disposeHost);
