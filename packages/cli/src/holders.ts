// On Windows the app runs this device's terminals, so a delete or move asks it
// to let go first, except for the terminal this process runs in, whose end
// would end this one.
import {
  controlContract,
  TERMINAL_ID_ENV,
} from "@shigomori/contracts/modules/control";
import { Holders } from "@shigomori/engine/Holders";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Control from "./Control.ts";

export const holders = Layer.effect(
  Holders,
  Effect.map(Control.Control, (control) => {
    const app = control.client(controlContract);
    return Holders.of({
      release: (owner) =>
        app
          .releaseHolders({ ...owner, spare: process.env[TERMINAL_ID_ENV] })
          .pipe(Effect.ignore),
    });
  }),
);
