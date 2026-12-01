import { defineConfig } from "vite";
import { fakeHostBaseConfig, webShellFallback } from "./vite.base";

const base = fakeHostBaseConfig({
  portKey: "FAKE_HOST_WEB_PORT",
  entry: "web.html",
});

export default defineConfig({
  ...base,
  plugins: [webShellFallback(() => true), ...(base.plugins ?? [])],
});
