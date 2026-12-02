import { defineConfig } from "vite";
import { fakeHostBaseConfig, webShellFallback } from "./vite.base";

const base = fakeHostBaseConfig({
  portKey: "FAKE_HOST_PORT",
  entry: "index.html",
});

// `?shell=web` opens the web shell here too, so one server poses both.
export default defineConfig({
  ...base,
  plugins: [
    webShellFallback((search) => search.get("shell") === "web"),
    ...(base.plugins ?? []),
  ],
});
