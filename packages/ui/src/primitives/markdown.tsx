import { useEffect, useLayoutEffect, useRef } from "react";
import {
  GITHUB_IMAGE_HOSTS,
  isAllowedImage,
} from "@shigomori/contracts/predicates/imageHosts";
import { isWebUrl } from "@shigomori/contracts/predicates/webUrl";
import DOMPurify from "dompurify";
import { marked } from "marked";
import { useOutside } from "../outside.tsx";
import { cn } from "../lib/utils.ts";

const LOADERS = new Set(["IMG", "SOURCE", "VIDEO", "AUDIO", "TRACK"]);
const URL_ATTRIBUTES = ["src", "srcset", "poster"];

const urlsOf = (attribute: string, value: string) =>
  attribute === "srcset"
    ? value
        .split(",")
        .map((candidate) => candidate.trim().split(/\s+/)[0] ?? "")
        .filter((url) => url !== "")
    : [value];

const isLocal = (url: string) =>
  !/^[a-z][a-z0-9+.-]*:/i.test(url) && !url.startsWith("//");

const loadsFrom = (
  attribute: string,
  value: string,
  hosts: readonly string[],
) => urlsOf(attribute, value).every((url) => isAllowedImage(url, hosts));

const REMOTE_SRC = "data-remote-src";
const LOCAL_SRC = "data-local-src";

// Dedicated DOMPurify instance so hooks stay scoped here. Server renders fall
// back to plain text.
const purify = DOMPurify(typeof window === "undefined" ? undefined : window);
if (purify.isSupported) {
  purify.addHook("uponSanitizeElement", (node, data) => {
    if (
      data.tagName === "input" &&
      (node as Element).getAttribute("type") !== "checkbox"
    ) {
      node.parentNode?.removeChild(node);
    }
  });
  purify.addHook("afterSanitizeAttributes", (node) => {
    // Inline styles and `background` go always: their url() loads from
    // anywhere.
    node.removeAttribute("style");
    // Strip class so untrusted markdown cannot apply app utility classes.
    node.removeAttribute("class");
    node.removeAttribute("background");
    const src = node.getAttribute("src");
    if (
      node.tagName === "IMG" &&
      src !== null &&
      !loadsFrom("src", src, GITHUB_IMAGE_HOSTS) &&
      URL.parse(src)?.protocol === "https:"
    ) {
      node.setAttribute(REMOTE_SRC, src);
      node.removeAttribute("src");
      node.removeAttribute("srcset");
    }
    if (node.tagName === "IMG" && src !== null && isLocal(src)) {
      node.setAttribute(LOCAL_SRC, src);
      node.removeAttribute("src");
      node.removeAttribute("srcset");
    }
    for (const attribute of URL_ATTRIBUTES) {
      const value = node.getAttribute(attribute);
      if (value === null) continue;
      if (loadsFrom(attribute, value, GITHUB_IMAGE_HOSTS)) continue;
      if (LOADERS.has(node.tagName)) {
        node.parentNode?.removeChild(node);
        return;
      }
      node.removeAttribute(attribute);
    }
    if (node.tagName === "IMG") {
      // A signed image (its signature is in the query) loads at once: lazily,
      // one under a fold would wait past its signature.
      const signed = node.getAttribute("src")?.includes("?");
      if (!signed) node.setAttribute("loading", "lazy");
      node.setAttribute("referrerpolicy", "no-referrer");
    }
    if (node.tagName === "INPUT") node.setAttribute("disabled", "");
  });
}

const PROSE = cn(
  "text-xs leading-relaxed break-words select-text",
  "[&>:first-child]:mt-0 [&>:last-child]:mb-0",
  "[&_p]:my-2",
  "[&_:is(h1,h2,h3,h4)]:mt-4 [&_:is(h1,h2,h3,h4)]:mb-1.5 [&_:is(h1,h2,h3,h4)]:font-semibold [&_:is(h1,h2,h3,h4)]:text-foreground",
  "[&_h1]:text-sm [&_h2]:text-sm [&_:is(h3,h4)]:text-xs",
  "[&_strong]:font-semibold [&_strong]:text-foreground",
  "[&_a]:underline [&_a]:underline-offset-2 [&_a:hover]:text-foreground",
  "[&_ul]:my-2 [&_ul]:list-disc [&_ul]:pl-5 [&_ol]:my-2 [&_ol]:list-decimal [&_ol]:pl-5 [&_li]:my-0.5",
  "[&_code]:rounded [&_code]:bg-muted [&_code]:px-1 [&_code]:py-0.5 [&_code]:font-mono [&_code]:text-2xs",
  "[&_pre]:my-2 [&_pre]:overflow-x-auto [&_pre]:rounded-md [&_pre]:bg-muted [&_pre]:p-3 [&_pre_code]:bg-transparent [&_pre_code]:p-0",
  "[&_img]:my-2 [&_img]:h-auto [&_img]:max-w-full",
  "[&_blockquote]:my-2 [&_blockquote]:border-l-2 [&_blockquote]:border-border [&_blockquote]:pl-3 [&_blockquote]:text-muted-foreground",
  "[&_hr]:my-4 [&_hr]:border-border",
  "[&_li:has(>input)]:list-none [&_li>input]:mr-1.5 [&_li>input]:align-middle",
  "[&_table]:my-2 [&_table]:block [&_table]:overflow-x-auto [&_:is(th,td)]:px-2 [&_:is(th,td)]:py-1 [&_:is(th,td):first-child]:pl-0 [&_th]:text-left [&_th]:font-semibold [&_th]:text-foreground",
);

const RENDERED_CAP = 100;
const withBreaks = new Map<string, string>();
const withoutBreaks = new Map<string, string>();

function htmlOf(source: string, breaks: boolean): string {
  const rendered = breaks ? withBreaks : withoutBreaks;
  let html = rendered.get(source);
  if (html === undefined) {
    html = purify.sanitize(
      marked.parse(source, { async: false, gfm: true, breaks }),
      { FORBID_TAGS: ["style", "form", "button"] },
    );
    rendered.set(source, html);
    if (rendered.size > RENDERED_CAP) {
      rendered.delete(rendered.keys().next().value ?? "");
    }
  }
  return html;
}

export function Markdown({
  source,
  remoteImage,
  className,
  images,
  localImage,
  breaks = true,
}: {
  source: string;
  remoteImage?: (url: string) => Promise<string>;
  className?: string;
  breaks?: boolean;
  images?: Readonly<Record<string, string>>;
  localImage?: (src: string) => Promise<string>;
}) {
  const { openUrl } = useOutside();
  const html = purify.isSupported ? htmlOf(source, breaks) : "";
  const ref = useRef<HTMLDivElement>(null);
  // Set innerHTML imperatively so re-renders with identical html do not wipe
  // images filled below.
  useLayoutEffect(() => {
    if (ref.current) ref.current.innerHTML = html;
  }, [html]);
  useLayoutEffect(() => {
    if (!images) return;
    for (const img of ref.current?.querySelectorAll<HTMLImageElement>(
      `img[${LOCAL_SRC}]`,
    ) ?? []) {
      const resolved = images[img.getAttribute(LOCAL_SRC) ?? ""];
      if (resolved !== undefined) img.src = resolved;
    }
  }, [html, images]);
  // Each loads as it nears the view, but a signed one at once: under a fold
  // it would wait past its signature.
  useEffect(() => {
    let current = true;
    const load = (img: Element) => {
      const remote = img.getAttribute(REMOTE_SRC);
      return (
        remote !== null
          ? remoteImage?.(remote)
          : localImage?.(img.getAttribute(LOCAL_SRC) ?? "")
      )?.then(
        (src) => {
          if (current && img instanceof HTMLImageElement) img.src = src;
        },
        // Clear src on failure so stale image content from a previous render
        // does not remain.
        () => {
          if (current) img.removeAttribute("src");
        },
      );
    };
    const nearing = new IntersectionObserver(
      (entries) => {
        for (const { target, isIntersecting } of entries) {
          if (!isIntersecting) continue;
          nearing.unobserve(target);
          void load(target);
        }
      },
      { rootMargin: "400px" },
    );
    if (remoteImage) {
      for (const img of ref.current?.querySelectorAll(`img[${REMOTE_SRC}]`) ??
        []) {
        if (img.getAttribute(REMOTE_SRC)?.includes("?")) void load(img);
        else nearing.observe(img);
      }
    }
    if (localImage) {
      for (const img of ref.current?.querySelectorAll(`img[${LOCAL_SRC}]`) ??
        []) {
        nearing.observe(img);
      }
    }
    return () => {
      current = false;
      nearing.disconnect();
    };
  }, [html, remoteImage, localImage]);
  if (!purify.isSupported) {
    return (
      <div
        data-slot="markdown"
        className={cn(PROSE, "whitespace-pre-wrap", className)}
      >
        {source}
      </div>
    );
  }
  return (
    // oxlint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions -- delegates the clicks of the links inside, which are the focusable controls (Enter on one fires this same click)
    <div
      ref={ref}
      data-slot="markdown"
      className={cn(PROSE, className)}
      onClick={(event) => {
        if (!(event.target instanceof Element)) return;
        const anchor = event.target.closest("a[href]");
        if (anchor === null) return;
        event.preventDefault();
        const href = anchor.getAttribute("href") ?? "";
        if (isWebUrl(href)) openUrl(href);
      }}
    />
  );
}
