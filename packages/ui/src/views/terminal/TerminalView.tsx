import {
  type DragEvent,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
} from "react";
import { FitAddon } from "@xterm/addon-fit";
import { UnicodeGraphemesAddon } from "@xterm/addon-unicode-graphemes";
import { WebLinksAddon } from "@xterm/addon-web-links";
import { WebglAddon } from "@xterm/addon-webgl";
import { Terminal } from "@xterm/xterm";
import {
  type ShellSyntax,
  TERMINAL_SCROLLBACK,
} from "@shigomori/contracts/schemas";
import { typedLines } from "@shigomori/contracts/typedLines";
import { Check, Copy } from "lucide-react";
import { useCopied } from "../../primitives/copy-button.tsx";
import { IconButton } from "../../primitives/icon-button.tsx";
import { viewerOs } from "../../lib/platform.ts";
import { usersAlone } from "../../lib/usersAlone.ts";
import { watchTheme } from "../../root.tsx";
import { TerminalTabToolbar } from "./TerminalTabsView.tsx";
import { readTerminalTheme, sameTheme } from "./terminalTheme.ts";

export type TerminalScreen = {
  readonly replay: (data: string, reset: boolean) => void;
  readonly write: (data: string) => void;
  readonly resize: (cols: number, rows: number) => void;
};

export type TerminalFeed = (screen: TerminalScreen) => () => void;

const fontWeightOf = (host: HTMLElement): number =>
  Number(host.ownerDocument.defaultView?.getComputedStyle(host).fontWeight) ||
  400;

const fontSizeOf = (host: HTMLElement): number =>
  Number.parseFloat(
    host.ownerDocument.defaultView?.getComputedStyle(host).fontSize ?? "",
  ) || 12;

// Debounce resize so multi-line prompts (like zsh themes) don't redraw and
// leave duplicate lines while dragging.
const SETTLE_MS = 150;

const SHOW_CURSOR = "\x1b[?25h";
const HIDE_CURSOR = "\x1b[?25l";

const textOf = (term: Terminal): string => {
  const buffer = term.buffer.active;
  const lines: string[] = [];
  for (let y = 0; y < buffer.length; y++) {
    const line = buffer.getLine(y);
    if (!line) continue;
    const text = line.translateToString(!buffer.getLine(y + 1)?.isWrapped);
    if (line.isWrapped && lines.length > 0) lines[lines.length - 1] += text;
    else lines.push(text);
  }
  return lines.join("\n").trimEnd();
};

// xterm sends one step per wheel event regardless of delta, making trackpads
// sluggish in TUIs. Re-dispatch one-line wheel events so xterm encodes each
// line, then send them together.
const scrollByLine = (
  term: Terminal,
  send: (data: string) => void,
): (() => boolean) => {
  let pixels = 0;
  let steps: string | undefined;
  term.onData((data) => {
    if (steps !== undefined) steps += data;
  });
  term.attachCustomWheelEventHandler((e) => {
    if (steps !== undefined) return true;
    if (
      term.modes.mouseTrackingMode === "none" &&
      term.buffer.active.type === "normal"
    ) {
      return true;
    }
    const cell = term.dimensions?.css.cell.height;
    if (!cell || e.deltaY === 0 || e.shiftKey) return false;
    pixels +=
      e.deltaMode === WheelEvent.DOM_DELTA_LINE
        ? e.deltaY * cell
        : e.deltaMode === WheelEvent.DOM_DELTA_PAGE
          ? e.deltaY * cell * term.rows
          : e.deltaY;
    const lines = Math.trunc(pixels / cell);
    pixels -= lines * cell;
    steps = "";
    for (let i = 0; i < Math.abs(lines); i++) {
      e.target?.dispatchEvent(
        new WheelEvent("wheel", {
          deltaY: Math.sign(lines),
          deltaMode: WheelEvent.DOM_DELTA_LINE,
          clientX: e.clientX,
          clientY: e.clientY,
          altKey: e.altKey,
          ctrlKey: e.ctrlKey,
          metaKey: e.metaKey,
          bubbles: true,
          cancelable: true,
        }),
      );
    }
    const encoded = steps;
    steps = undefined;
    if (encoded !== "") send(encoded);
    return false;
  });
  return () => steps !== undefined;
};

const holdsFiles = (e: DragEvent): boolean =>
  e.dataTransfer.types.includes("Files");

const macEditKey = (
  e: KeyboardEvent,
  keys: Readonly<Record<string, string>>,
): string | undefined =>
  e.ctrlKey || e.shiftKey || e.metaKey === e.altKey
    ? undefined
    : keys[`${e.metaKey ? "Meta" : "Alt"}+${e.key}`];

const isZoomKey = (e: KeyboardEvent): boolean =>
  e.ctrlKey && !e.altKey && !e.metaKey && ["=", "+", "-", "0"].includes(e.key);

const windowsEditKeys = (term: Terminal, e: KeyboardEvent): boolean => {
  if (isZoomKey(e)) return false;
  if (e.altKey && e.key === "F4") return false;
  if (!e.ctrlKey || e.altKey || e.metaKey) return true;
  const key = e.key.toLowerCase();
  // Let the browser handle paste so xterm receives the paste event.
  if (key === "v") return false;
  if (key !== "c") return true;
  if (!term.hasSelection()) return !e.shiftKey;
  if (e.type === "keydown") {
    e.preventDefault();
    void navigator.clipboard.writeText(term.getSelection());
    term.clearSelection();
  }
  return false;
};

export function TerminalView({
  feed,
  syntax,
  live,
  onInput,
  onFit,
  onLink,
  pathOfFile,
  lineFeedsReturn = false,
  fontSize,
  active = true,
}: {
  feed: TerminalFeed;
  syntax: ShellSyntax;
  live: boolean;
  onInput: (data: string) => void;
  onFit: (cols: number, rows: number) => void;
  onLink: (uri: string) => void;
  pathOfFile?: (file: File) => string;
  lineFeedsReturn?: boolean;
  fontSize?: number;
  active?: boolean;
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  const termRef = useRef<Terminal | null>(null);
  const proposeRef = useRef<((claim: boolean) => void) | null>(null);
  const isActive = useEffectEvent(() => active);
  const lines = typedLines[syntax];
  const input = useEffectEvent(onInput);
  const fitTo = useEffectEvent(onFit);
  const link = useEffectEvent(onLink);
  const sizeOf = useEffectEvent(
    (host: HTMLElement) => fontSize ?? fontSizeOf(host),
  );
  const [copied, copy] = useCopied(() =>
    termRef.current ? textOf(termRef.current) : "",
  );

  // Wait for both font faces before opening xterm, which caches fallback glyphs
  // permanently. \ue0b0 triggers loading the Nerd Font symbols face.
  const [fontsIn, setFontsIn] = useState(false);
  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    let cancelled = false;
    const doc = host.ownerDocument;
    const family = doc.defaultView?.getComputedStyle(host).fontFamily ?? "";
    void doc.fonts
      .load(`${sizeOf(host)}px ${family}`, "a\ue0b0")
      .catch(() => {})
      .then(() => {
        if (!cancelled) setFontsIn(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const host = hostRef.current;
    if (!host || !fontsIn) return;
    let theme = readTerminalTheme(host);
    const term = new Terminal({
      fontFamily:
        host.ownerDocument.defaultView?.getComputedStyle(host).fontFamily,
      fontWeight: fontWeightOf(host),
      fontSize: sizeOf(host),
      lineHeight: 1,
      cursorBlink: true,
      scrollback: TERMINAL_SCROLLBACK,
      theme,
      // Required by UnicodeGraphemesAddon.
      allowProposedApi: true,
      vtExtensions: { kittyKeyboard: true },
      convertEol: lineFeedsReturn,
      // Handle OSC 8 hyperlinks ourselves so xterm doesn't call confirm() and
      // window.open.
      linkHandler: { activate: (_event, uri) => link(uri) },
    });
    // Keep non-edit Cmd chords with the window instead of letting kitty mode
    // send them to the shell.
    if (viewerOs === "mac") {
      term.attachCustomKeyEventHandler((e) => {
        const key = macEditKey(e, lines.macEditKeys);
        if (key === undefined && !e.metaKey) return true;
        if (e.type === "keydown") {
          if (key !== undefined) {
            e.preventDefault();
            term.input(key);
          } else if (e.key === "a" && !e.altKey && !e.ctrlKey) {
            term.selectAll();
          }
        }
        return false;
      });
    } else if (viewerOs === "windows") {
      term.attachCustomKeyEventHandler((e) => windowsEditKeys(term, e));
    } else {
      term.attachCustomKeyEventHandler((e) => !isZoomKey(e));
    }
    term.loadAddon(new UnicodeGraphemesAddon());
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.loadAddon(new WebLinksAddon((_event, uri) => link(uri)));
    term.open(host);
    try {
      const webgl = new WebglAddon();
      webgl.onContextLoss(() => webgl.dispose());
      term.loadAddon(webgl);
    } catch {}
    termRef.current = term;

    // Only the focused terminal sends input and query replies, and only after
    // replay finishes parsing.
    let replayed = true;
    // Wheel events don't require focus.
    const scrolling = scrollByLine(term, (data) => {
      if (replayed) input(data);
    });
    const dataSub = term.onData((data) => {
      if (
        replayed &&
        !scrolling() &&
        host.contains(host.ownerDocument.activeElement)
      ) {
        input(data);
      }
    });

    let proposed = "";
    const propose = (claim: boolean) => {
      if (host.offsetWidth === 0 || host.offsetHeight === 0) return;
      const size = fit.proposeDimensions();
      if (!size || !Number.isFinite(size.cols) || !Number.isFinite(size.rows)) {
        return;
      }
      const cols = Math.max(2, size.cols);
      const rows = Math.max(1, size.rows);
      const key = `${cols}x${rows}`;
      if (!claim && key === proposed) return;
      proposed = key;
      fitTo(cols, rows);
    };
    proposeRef.current = propose;
    // First ResizeObserver delivery fires immediately so the shell leaves its
    // default size right away.
    let settling: ReturnType<typeof setTimeout> | undefined;
    const observer = new ResizeObserver(() => {
      clearTimeout(settling);
      if (proposed === "") propose(false);
      else settling = setTimeout(() => propose(false), SETTLE_MS);
    });
    observer.observe(host);
    // Focused terminal claims the shared PTY size.
    const onFocus = () => propose(true);
    term.textarea?.addEventListener("focus", onFocus);

    // Watch DOM attributes because theme classes update after React effects.
    // Skip unchanged themes to avoid full xterm repaints.
    const themeRoot = host.closest("[data-theme-scope]");
    const unwatchTheme = themeRoot
      ? watchTheme(themeRoot, () => {
          const weight = fontWeightOf(host);
          if (term.options.fontWeight !== weight) {
            term.options.fontWeight = weight;
          }
          const next = readTerminalTheme(host);
          if (sameTheme(theme, next)) return;
          theme = next;
          term.options.theme = next;
        })
      : undefined;

    // Fit before replaying so xterm wraps replayed output at the current grid
    // size.
    if (host.offsetWidth > 0 && host.offsetHeight > 0) fit.fit();
    const stop = feed({
      replay: (data, reset) => {
        if (reset) {
          term.reset();
          // Reclaim size on restart since focus stays on this view without
          // firing a new focus event.
          if (host.contains(host.ownerDocument.activeElement)) propose(true);
        }
        if (data.length === 0) return;
        replayed = false;
        term.write(data, () => {
          replayed = true;
        });
      },
      write: (data) => term.write(data),
      resize: (cols, rows) => {
        if (cols !== term.cols || rows !== term.rows) term.resize(cols, rows);
      },
    });
    if (isActive()) term.focus();

    return () => {
      stop();
      unwatchTheme?.();
      observer.disconnect();
      clearTimeout(settling);
      term.textarea?.removeEventListener("focus", onFocus);
      dataSub.dispose();
      term.dispose();
      termRef.current = null;
      proposeRef.current = null;
    };
  }, [feed, fontsIn, lines, lineFeedsReturn]);

  // Reclaim size and focus when a kept-alive tab becomes active again.
  const wasActive = useRef(active);
  useEffect(() => {
    if (active && !wasActive.current) {
      proposeRef.current?.(true);
      termRef.current?.focus();
    }
    wasActive.current = active;
  }, [active]);

  // Font size changes the grid without triggering ResizeObserver.
  useEffect(() => {
    const term = termRef.current;
    const host = hostRef.current;
    if (!term || !host) return;
    term.options.fontSize = sizeOf(host);
    proposeRef.current?.(false);
  }, [fontSize]);

  // Move focus to the active tab on exit so app shortcuts work again.
  // On restart, reclaim size and focus unless focus moved elsewhere.
  const wasLive = useRef(live);
  useEffect(() => {
    const term = termRef.current;
    if (!term) return;
    term.options.disableStdin = !live;
    term.write(live ? SHOW_CURSOR : HIDE_CURSOR);
    const host = hostRef.current;
    if (!live && host?.contains(host.ownerDocument.activeElement)) {
      const tab = host
        .closest("[data-slot=terminal-tabs]")
        ?.querySelector<HTMLElement>(
          "[data-slot=terminal-tab-pick][aria-selected=true]",
        );
      if (tab) tab.focus();
      else term.blur();
    }
    if (live && !wasLive.current) {
      proposeRef.current?.(true);
      const document = host?.ownerDocument;
      const focused = document?.activeElement;
      const tabs = host?.closest("[data-slot=terminal-tabs]");
      if (
        focused == null ||
        focused === document?.body ||
        tabs?.contains(focused) === true
      ) {
        term.focus();
      }
    }
    wasLive.current = live;
  }, [live, fontsIn, feed]);

  const dropPath = live ? pathOfFile : undefined;
  const onDrop = (e: DragEvent<HTMLDivElement>) => {
    const term = termRef.current;
    if (!term || !dropPath || !holdsFiles(e)) return;
    e.preventDefault();
    const paths = [...e.dataTransfer.files]
      .map(dropPath)
      .filter((path) => path !== "");
    if (paths.length === 0) return;
    term.focus();
    term.paste(`${paths.map(lines.dropped).join(" ")} `);
  };

  // Padding must stay on the wrapper because FitAddon measures the inner host's
  // full box. isolate keeps xterm's z-index inside this container.
  return (
    <div
      data-slot="terminal"
      data-keyboard-surface="raw"
      {...usersAlone("terminal")}
      className={`group/terminal isolate h-full w-full overflow-hidden bg-card px-3 py-1 font-terminal text-xs${active ? "" : " hidden"}`}
      onDragOver={(e) => {
        if (dropPath && holdsFiles(e)) e.preventDefault();
      }}
      onDrop={onDrop}
    >
      <TerminalTabToolbar>
        <IconButton
          onClick={copy}
          aria-label="Copy output"
          className="order-first rounded-full"
        >
          {copied ? (
            <Check className="size-3.5 text-foreground" />
          ) : (
            <Copy className="size-3.5" />
          )}
        </IconButton>
      </TerminalTabToolbar>
      <div
        ref={hostRef}
        className="h-full w-full overflow-hidden opacity-60 transition-opacity group-focus-within/terminal:opacity-100 [&_.xterm-viewport]:bg-transparent"
      />
    </div>
  );
}
