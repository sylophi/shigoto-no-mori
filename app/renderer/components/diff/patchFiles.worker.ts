// Off the window's thread: pierre takes a third of a second and more over a
// branch's patch of tens of megabytes.
import { parsePatchFiles } from "@pierre/diffs";

addEventListener("message", (event: MessageEvent<string>) => {
  postMessage(parsePatchFiles(event.data).flatMap((patch) => patch.files));
});
