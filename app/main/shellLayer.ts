// HostProcess sits on top so quit stops the host before tearing down Updater
// below it.
import { powerMonitor } from "electron";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { lifetime } from "@shared/lifetimes";
import * as HostProcess from "./hostProcess";
import * as Guide from "./electron/guide";
import { loginItemLayer } from "./electron/liveness";
import * as Updater from "./electron/updater";
import { shellLinkLayer } from "./ipc/register";

// Sleep kills remote sockets silently, so probe immediately on resume.
const wake = () => {
  void Effect.runFork(Effect.ignore(HostProcess.host().wake()));
};
const resumeProbe = lifetime(
  "the resume probe",
  Effect.sync(() => {
    powerMonitor.on("resume", wake);
  }),
  () => {
    powerMonitor.off("resume", wake);
  },
);

export const layer = (
  host: Parameters<typeof HostProcess.layer>[0],
  { loginItem }: { readonly loginItem: boolean },
) =>
  HostProcess.layer(host).pipe(
    Layer.provideMerge(
      Layer.mergeAll(
        Updater.layer,
        resumeProbe,
        shellLinkLayer,
        Guide.layer,
        loginItem ? loginItemLayer : Layer.empty,
      ),
    ),
  );
