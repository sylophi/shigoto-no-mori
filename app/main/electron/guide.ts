import { randomBytes } from "node:crypto";
import { BrowserWindow, type WebContents } from "electron";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import { callFailureOf, type CallFailure } from "@shigomori/contracts/errors";
import {
  guideContract,
  type GuideAction,
  type GuideHarness,
  type GuideKey,
  type GuideReply,
  type GuideStart,
  type GuideState,
} from "@shigomori/contracts/modules/guide";
import { USERS_ALONE } from "@shigomori/ui/lib/usersAlone.ts";
import { layerLatch } from "@shared/layerLatch";
import { host } from "../hostProcess";
import { broadcast } from "../ipc/register";
import { axOutline } from "./axOutline";
import { liveWindow, navigateWindow, onWindowClosed } from "./windows";

export class GuideSessionEnded extends Schema.TaggedError<GuideSessionEnded>()(
  "GuideSessionEnded",
  {},
) {
  get code(): string {
    return "guide-ended";
  }

  override get message(): string {
    return "This guide has ended: the user stopped it or closed its window.";
  }
}

export class GuideRefused extends Schema.TaggedError<GuideRefused>()(
  "GuideRefused",
  { reason: Schema.Literals(["destructive", "access", "terminal"]) },
) {
  get code(): string {
    return "guide-refused";
  }

  override get message(): string {
    switch (this.reason) {
      case "destructive":
        return "That control is the user's to use: it deletes, removes, signs out or runs code. Point at it and let them decide.";
      case "access":
        return "That control lets the user's other devices into this machine, which is theirs to decide. Point at it and let them.";
      case "terminal":
        return "The app's terminals are the user's. Use your own shell instead.";
    }
  }
}

export class GuideTargetGone extends Schema.TaggedError<GuideTargetGone>()(
  "GuideTargetGone",
  { ref: Schema.Int },
) {
  get code(): string {
    return "guide-stale-ref";
  }

  override get message(): string {
    return `Ref ${this.ref} is no longer in the window. Look again.`;
  }
}

export class GuidePageFailed extends Schema.TaggedError<GuidePageFailed>()(
  "GuidePageFailed",
  { method: Schema.String, cause: Schema.Defect() },
) {
  get code(): string {
    return "guide-page";
  }

  override get message(): string {
    return `The window didn't answer ${this.method}.`;
  }
}

const PROTOCOL = "1.3";

const SETTLE = "150 millis";

// Re-attach if DevTools detached the debugger.
const attach = (webContents: WebContents) =>
  Effect.try({
    try: () => {
      if (!webContents.debugger.isAttached()) {
        webContents.debugger.attach(PROTOCOL);
      }
    },
    catch: (cause) => new GuidePageFailed({ method: "attach", cause }),
  });

const attached = (webContents: WebContents) =>
  Effect.acquireRelease(attach(webContents), () =>
    Effect.sync(() => {
      if (!webContents.isDestroyed() && webContents.debugger.isAttached()) {
        webContents.debugger.detach();
      }
    }),
  );

const attachPage = (windowId: number) =>
  Effect.gen(function* () {
    const live = liveWindow(windowId);
    if (live === undefined) return yield* new GuideSessionEnded();
    const { webContents } = live;
    yield* attached(webContents);
    const send = (method: string, params?: Record<string, unknown>) =>
      attach(webContents).pipe(
        Effect.andThen(
          Effect.tryPromise({
            try: (): Promise<unknown> =>
              webContents.debugger.sendCommand(method, params),
            catch: (cause) => new GuidePageFailed({ method, cause }),
          }),
        ),
      );
    return {
      send,
      route: Effect.sync(() => liveWindow(windowId)?.route ?? ""),
      navigate: (route: string) =>
        Effect.sync(() => navigateWindow(windowId, route)),
      // Downscale to logical window size rather than physical HiDPI pixels.
      screenshot: Effect.tryPromise({
        try: async () => {
          const image = await webContents.capturePage();
          const [width] =
            BrowserWindow.fromWebContents(webContents)?.getContentSize() ?? [];
          return (width === undefined ? image : image.resize({ width }))
            .toPNG()
            .toString("base64");
        },
        catch: (cause) => new GuidePageFailed({ method: "capturePage", cause }),
      }),
      settle: Effect.sleep(SETTLE),
    };
  });

type GuidePage = Effect.Success<ReturnType<typeof attachPage>>;

const tellWindow = (windowId: number, state: GuideState | null) =>
  Effect.sync(() => {
    const live = liveWindow(windowId);
    if (live !== undefined) {
      broadcast(guideContract, "changed", state, live.webContents);
    }
  });

const closedWindows = Stream.callback<number>((queue) =>
  Effect.acquireRelease(
    Effect.sync(() =>
      onWindowClosed((windowId) => Queue.offerUnsafe(queue, windowId)),
    ),
    (forget) => Effect.sync(forget),
  ),
);

type Session = {
  readonly token: string;
  readonly windowId: number;
  readonly harness: GuideHarness;
  readonly scope: Scope.Closeable;
  page: GuidePage | undefined;
  point: GuideState["point"];
};

export class Guide extends Context.Service<
  Guide,
  {
    readonly start: (
      windowId: number,
      start: GuideStart,
    ) => Effect.Effect<void, CallFailure>;
    readonly end: (windowId: number) => Effect.Effect<void>;
    readonly read: (windowId: number) => Effect.Effect<GuideState | null>;
    readonly drive: (
      token: string,
      action: GuideAction,
    ) => Effect.Effect<
      GuideReply,
      GuideSessionEnded | GuideRefused | GuideTargetGone | GuidePageFailed
    >;
  }
>()("sm/shell/Guide") {}

const CONTROL_OF = `(node) => {
  if (node === null) return null;
  const control =
    node.closest('button, a, [role="button"], [role="menuitem"], [role="switch"], [role="checkbox"], [role="option"], [role="tab"]') ?? node;
  const variant = control.closest("[data-variant]")?.getAttribute("data-variant") ?? "";
  const name = control.getAttribute("aria-label") ?? control.textContent ?? "";
  return { variant, name: name.trim().slice(0, 200) };
}`;

const ALONE_OF = `(node) =>
  node?.closest?.("[${USERS_ALONE}]")?.getAttribute("${USERS_ALONE}") ?? null`;

// Checks both the element and elementFromPoint(x, y) because clicks hit the topmost element.
const INSPECT = `function () {
  const el = this.nodeType === 1 ? this : this.parentElement;
  if (el === null) return null;
  const controlOf = ${CONTROL_OF};
  const aloneOf = ${ALONE_OF};
  el.scrollIntoView({ block: "nearest", inline: "nearest" });
  const r = el.getBoundingClientRect();
  const x = r.x + r.width / 2;
  const y = r.y + r.height / 2;
  const hit = el.ownerDocument.elementFromPoint(x, y);
  return {
    controls: [controlOf(el), controlOf(hit)].filter((c) => c !== null),
    alone: aloneOf(el) ?? aloneOf(hit),
    terminal: el.closest(".xterm") !== null,
    x,
    y,
  };
}`;

const FOCUSED = `(() => {
  const el = document.activeElement;
  const controlOf = ${CONTROL_OF};
  const aloneOf = ${ALONE_OF};
  const control = controlOf(el);
  return {
    controls: control === null ? [] : [control],
    alone: aloneOf(el),
    terminal: el !== null && el.closest(".xterm") !== null,
  };
})()`;

// Fallback guard for destructive controls lacking a data-users-alone attribute.
const DESTRUCTIVE_NAME =
  /\b(delete|remove|discard|sign out|revoke|tear down|nuke|erase|wipe|drop|forget|unlink|uninstall)\b/i;

const aloneFor = (facts: Facts): GuideRefused["reason"] | undefined => {
  if (facts.terminal || facts.alone === "terminal") return "terminal";
  if (facts.alone === "access") return "access";
  if (
    facts.alone !== null ||
    facts.controls.some(
      ({ variant, name }) =>
        variant.endsWith("destructive") || DESTRUCTIVE_NAME.test(name),
    )
  ) {
    return "destructive";
  }
  return undefined;
};

const TARGET = "data-guide-target";

const UNMARK = `for (const el of document.querySelectorAll("[${TARGET}]")) el.removeAttribute("${TARGET}");`;

const MARK = `function () {
  ${UNMARK}
  const el = this.nodeType === 1 ? this : this.parentElement;
  if (el === null) return;
  el.setAttribute("${TARGET}", "");
  el.scrollIntoView({ block: "nearest", inline: "nearest" });
}`;

const SELECT = `function () {
  if (typeof this.select === "function") return this.select();
  const range = this.ownerDocument.createRange();
  range.selectNodeContents(this);
  const selection = this.ownerDocument.getSelection();
  selection.removeAllRanges();
  selection.addRange(range);
}`;

const factsFields = {
  controls: Schema.Array(
    Schema.Struct({ variant: Schema.String, name: Schema.String }),
  ),
  alone: Schema.NullOr(Schema.String),
  terminal: Schema.Boolean,
};
type Facts = Schema.Struct<typeof factsFields>["Type"];
const decodeSpot = Schema.decodeUnknownOption(
  Schema.NullOr(
    Schema.Struct({ ...factsFields, x: Schema.Number, y: Schema.Number }),
  ),
);
const decodeFacts = Schema.decodeUnknownOption(Schema.Struct(factsFields));
// Fail closed when inspecting the focused element throws.
const UNREADABLE: Facts = {
  controls: [],
  alone: "unreadable",
  terminal: false,
};

const KEYS: Record<
  GuideKey,
  { readonly code: string; readonly keyCode: number; readonly text?: string }
> = {
  Enter: { code: "Enter", keyCode: 13, text: "\r" },
  Escape: { code: "Escape", keyCode: 27 },
  Tab: { code: "Tab", keyCode: 9 },
  Space: { code: "Space", keyCode: 32, text: " " },
  Backspace: { code: "Backspace", keyCode: 8 },
  ArrowUp: { code: "ArrowUp", keyCode: 38 },
  ArrowDown: { code: "ArrowDown", keyCode: 40 },
  ArrowLeft: { code: "ArrowLeft", keyCode: 37 },
  ArrowRight: { code: "ArrowRight", keyCode: 39 },
};

const SETTLES = new Set<GuideAction["_tag"]>([
  "navigate",
  "click",
  "fill",
  "press",
]);

const stateOf = (session: Session): GuideState => ({
  harness: session.harness,
  point: session.point,
});

const mouse = (
  page: GuidePage,
  type: string,
  spot: { readonly x: number; readonly y: number },
) =>
  page.send("Input.dispatchMouseEvent", {
    type,
    x: spot.x,
    y: spot.y,
    button: "left",
    clickCount: 1,
  });

const sendKey = (page: GuidePage, key: GuideKey) =>
  Effect.gen(function* () {
    const { code, keyCode, text } = KEYS[key];
    const name = key === "Space" ? " " : key;
    yield* page.send("Input.dispatchKeyEvent", {
      type: text === undefined ? "rawKeyDown" : "keyDown",
      key: name,
      code,
      windowsVirtualKeyCode: keyCode,
      ...(text === undefined ? {} : { text }),
    });
    yield* page.send("Input.dispatchKeyEvent", {
      type: "keyUp",
      key: name,
      code,
      windowsVirtualKeyCode: keyCode,
    });
  });

const decodeEvaluated = Schema.decodeUnknownOption(
  Schema.Struct({
    result: Schema.Struct({ value: Schema.optional(Schema.Unknown) }),
  }),
);
const valueOf = (answer: unknown): unknown =>
  Option.getOrUndefined(
    Option.map(decodeEvaluated(answer), ({ result }) => result.value),
  );
const decodeObjectId = Schema.decodeUnknownOption(
  Schema.Struct({ object: Schema.Struct({ objectId: Schema.String }) }),
);

const make = Effect.gen(function* () {
  const sessions = yield* Ref.make<ReadonlyMap<string, Session>>(new Map());
  // Serializes input actions so they never interleave.
  const lock = yield* Semaphore.make(1);
  // Serializes start calls per window. end() intentionally bypasses this because
  // terminal launches can hang on a macOS automation permission prompt.
  const starts = yield* Semaphore.make(1);

  const byWindow = (windowId: number) =>
    Effect.map(Ref.get(sessions), (all) =>
      [...all.values()].find((session) => session.windowId === windowId),
    );

  const close = (session: Session) =>
    Effect.gen(function* () {
      yield* Ref.update(sessions, (all) => {
        const next = new Map(all);
        next.delete(session.token);
        return next;
      });
      yield* Scope.close(session.scope, Exit.void);
    });

  const tell = (session: Session) =>
    tellWindow(session.windowId, stateOf(session));

  // Re-read current session after close so an overlapping start is not overwritten with null.
  const endSession = (session: Session) =>
    Effect.gen(function* () {
      yield* close(session);
      const now = yield* byWindow(session.windowId);
      yield* tellWindow(
        session.windowId,
        now === undefined ? null : stateOf(now),
      );
    });

  const end = Effect.fn("Guide.end")(function* (windowId: number) {
    const session = yield* byWindow(windowId);
    if (session !== undefined) yield* endSession(session);
  });

  const start = Effect.fn("Guide.start")(function* (
    windowId: number,
    { harness, terminal }: GuideStart,
  ) {
    const previous = yield* byWindow(windowId);
    const session: Session = {
      token: randomBytes(32).toString("base64url"),
      windowId,
      harness,
      scope: yield* Scope.make(),
      page: undefined,
      point: null,
    };
    // Swap in the new session before closing the old one so a concurrent end() cancels the new one.
    yield* Ref.update(sessions, (all) => {
      const next = new Map(all);
      if (previous !== undefined) next.delete(previous.token);
      return next.set(session.token, session);
    });
    if (previous !== undefined) {
      yield* Scope.close(previous.scope, Exit.void);
    }
    if (!(yield* Ref.get(sessions)).has(session.token)) return;
    yield* tell(session);
    yield* host()
      .guideLaunch({ session: session.token, harness, terminal })
      .pipe(
        Effect.mapError(callFailureOf),
        Effect.onError(() => endSession(session)),
      );
  }, starts.withPermits(1));

  const read = Effect.fn("Guide.read")(function* (windowId: number) {
    const session = yield* byWindow(windowId);
    return session === undefined ? null : stateOf(session);
  });

  const pageOf = (session: Session) =>
    Effect.gen(function* () {
      if (session.page !== undefined) return session.page;
      const page = yield* attachPage(session.windowId).pipe(
        Scope.provide(session.scope),
      );
      yield* Scope.addFinalizer(
        session.scope,
        page
          .send("Runtime.evaluate", { expression: UNMARK })
          .pipe(Effect.ignore),
      );
      session.page = page;
      return page;
    });

  const objectOf = (page: GuidePage, ref: number) =>
    page.send("DOM.resolveNode", { backendNodeId: ref }).pipe(
      Effect.map((answer) =>
        Option.getOrUndefined(
          Option.map(decodeObjectId(answer), ({ object }) => object.objectId),
        ),
      ),
      Effect.orElseSucceed(() => undefined),
      Effect.filterOrFail(
        (objectId): objectId is string => objectId !== undefined,
        () => new GuideTargetGone({ ref }),
      ),
    );

  const call = (page: GuidePage, objectId: string, fn: string) =>
    Effect.map(
      page.send("Runtime.callFunctionOn", {
        objectId,
        functionDeclaration: fn,
        returnByValue: true,
      }),
      valueOf,
    );

  const spotOf = (page: GuidePage, ref: number) =>
    Effect.gen(function* () {
      const objectId = yield* objectOf(page, ref);
      const spot = Option.getOrNull(
        decodeSpot(yield* call(page, objectId, INSPECT)),
      );
      if (spot === null) return yield* new GuideTargetGone({ ref });
      const alone = aloneFor(spot);
      if (alone !== undefined)
        return yield* new GuideRefused({ reason: alone });
      return { ...spot, objectId };
    });

  const focused = (page: GuidePage) =>
    Effect.map(
      page.send("Runtime.evaluate", {
        expression: FOCUSED,
        returnByValue: true,
      }),
      (answer) =>
        Option.getOrElse(decodeFacts(valueOf(answer)), () => UNREADABLE),
    );

  const act = (
    session: Session,
    page: GuidePage,
    action: Exclude<GuideAction, { readonly _tag: "end" }>,
  ) =>
    Match.valueTags(action, {
      look: () =>
        Effect.map(page.send("Accessibility.getFullAXTree"), (answer) => ({
          tree: axOutline(answer),
        })),
      screenshot: () => Effect.map(page.screenshot, (png) => ({ png })),
      navigate: ({ route }) => Effect.as(page.navigate(route), {}),
      click: ({ ref }) =>
        Effect.gen(function* () {
          const spot = yield* spotOf(page, ref);
          yield* mouse(page, "mouseMoved", spot);
          yield* mouse(page, "mousePressed", spot);
          yield* mouse(page, "mouseReleased", spot);
          return {};
        }),
      fill: ({ ref, text }) =>
        Effect.gen(function* () {
          const spot = yield* spotOf(page, ref);
          yield* page.send("DOM.focus", { backendNodeId: ref });
          yield* call(page, spot.objectId, SELECT);
          yield* text === ""
            ? sendKey(page, "Backspace")
            : page.send("Input.insertText", { text });
          return {};
        }),
      press: ({ key }) =>
        Effect.gen(function* () {
          const facts = yield* focused(page);
          const alone = aloneFor(facts);
          // Allow navigation keys off a protected control, but block activation and all terminal keys.
          if (
            alone === "terminal" ||
            (alone !== undefined && (key === "Enter" || key === "Space"))
          ) {
            return yield* new GuideRefused({ reason: alone });
          }
          yield* sendKey(page, key);
          return {};
        }),
      point: ({ ref, say }) =>
        Effect.gen(function* () {
          yield* call(page, yield* objectOf(page, ref), MARK);
          session.point = { say, seq: (session.point?.seq ?? 0) + 1 };
          yield* tell(session);
          return {};
        }),
      clear: () =>
        Effect.gen(function* () {
          yield* page.send("Runtime.evaluate", { expression: UNMARK });
          session.point = null;
          yield* tell(session);
          return {};
        }),
    });

  const drive = Effect.fn("Guide.drive")(function* (
    token: string,
    action: GuideAction,
  ) {
    return yield* lock.withPermits(1)(
      Effect.gen(function* () {
        const session = (yield* Ref.get(sessions)).get(token);
        if (session === undefined) return yield* new GuideSessionEnded();
        yield* Effect.annotateCurrentSpan("action", action["_tag"]);
        if (action["_tag"] === "end") {
          yield* endSession(session);
          return { route: "" };
        }
        const page = yield* pageOf(session);
        const extra = yield* act(session, page, action);
        if (SETTLES.has(action["_tag"])) yield* page.settle;
        return { route: yield* page.route, ...extra };
      }),
    );
  });

  yield* Effect.forkScoped(Stream.runForEach(closedWindows, end));

  yield* Effect.addFinalizer(() =>
    Effect.flatMap(Ref.get(sessions), (all) =>
      Effect.forEach(all.values(), close, { discard: true }),
    ),
  );

  return Guide.of({ start, end, read, drive });
});

const guide = layerLatch<{
  readonly service: Guide["Service"];
  readonly context: Context.Context<never>;
}>("The guide");

export const layer = Layer.effectDiscard(
  guide.provide(
    Effect.gen(function* () {
      const service = yield* Guide;
      return { service, context: yield* Effect.context<never>() };
    }),
  ),
).pipe(Layer.provide(Layer.effect(Guide, make)));

export const onGuide = <A, E>(
  use: (service: Guide["Service"]) => Effect.Effect<A, E>,
): Promise<A> =>
  Effect.runPromise(guide.get).then(({ service, context }) =>
    Effect.runPromiseWith(context)(use(service)),
  );
