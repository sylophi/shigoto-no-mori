import * as Schema from "effect/Schema";
import { isWebUrl } from "../predicates/webUrl.ts";

// Only web URLs: an externally-sourced link (a PR check's target_url) could
// otherwise launch local apps or files.
export const ShellOpenExternalPayloadSchema = Schema.Struct({
  url: Schema.String.check(
    Schema.makeFilter(
      (url: string) => isWebUrl(url) || "Only http(s) URLs can be opened",
    ),
  ),
});
