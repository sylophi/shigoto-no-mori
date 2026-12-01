import { defineConfig } from "vite";
import { fakeHostBaseConfig } from "./vite.base";

export default defineConfig(
  fakeHostBaseConfig({ portKey: "FAKE_HOST_PORT", entry: "index.html" }),
);
