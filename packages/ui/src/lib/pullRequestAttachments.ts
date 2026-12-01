import {
  ATTACHMENT_IMAGE_EXTENSIONS,
  ATTACHMENT_VIDEO_EXTENSIONS,
} from "@shigomori/contracts/schemas";
import {
  attachmentExtension,
  attachmentReference,
} from "@shigomori/contracts/attachments";

// Attachments are referenced in the text as `./<name>`, which is how gh's
// --attach finds where an uploaded file goes.

export interface Attachment {
  id: string;
  // A link still being fetched goes by its id until its type names it.
  name: string;
  label?: string;
  previewUrl: string | null;
  status: "staging" | "staged" | "failed";
  error?: string;
}

export const ATTACHMENT_ACCEPT = Object.keys({
  ...ATTACHMENT_IMAGE_EXTENSIONS,
  ...ATTACHMENT_VIDEO_EXTENSIONS,
}).join(",");

export function isVideo(type: string): boolean {
  return Object.hasOwn(ATTACHMENT_VIDEO_EXTENSIONS, type);
}

export function newAttachmentId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

// The extension is the type's, which is what gh goes by.
export function attachmentName(
  file: { name: string; type: string },
  stems: ReadonlySet<string>,
): string {
  const ext = attachmentExtension(file.type);
  const stem = clean(stemOf(file.name)).slice(0, 80) || "file";
  return `${unique(stem, stems)}${ext ? `.${ext}` : ""}`;
}

// A new name takes a stem none of them has, so no extension can make two the
// same.
export function attachmentStems(
  attachments: readonly Attachment[],
): Set<string> {
  return new Set(attachments.map((a) => a.label ?? stemOf(a.name)));
}

export function stemOf(fileName: string): string {
  const dot = fileName.lastIndexOf(".");
  return dot > 0 ? fileName.slice(0, dot) : fileName;
}

function unique(stem: string, stems: ReadonlySet<string>): string {
  let n = 1;
  const named = () => (n > 1 ? `${stem}-${n}` : stem);
  while (stems.has(named())) n += 1;
  return named();
}

function clean(part: string): string {
  return part
    .replace(/[^A-Za-z0-9._-]+/g, "-")
    .replace(/^[^A-Za-z0-9]+/, "")
    .replace(/-+$/, "");
}

// Alone in its paragraph, a video becomes a player on GitHub.
export function attachmentMarkdown(name: string, alt: string): string {
  return `![${altMarkdown(alt)}](${attachmentReference(name)})`;
}

// An unescaped backslash would escape the `]`.
function altMarkdown(alt: string): string {
  return alt.replace(/[[\]]/g, "").replace(/\\/g, "\\\\");
}

export function withFetchedName(
  body: string,
  id: string,
  stem: string,
  name: string,
  alt: string,
): string {
  const placeholderAlt = uploadingAlt(stem);
  return body.replace(
    new RegExp(
      `!\\[([^\\]]*)\\]\\(${escapeRegExp(attachmentReference(id))}\\)`,
      "g",
    ),
    (_, written: string) =>
      `![${written === placeholderAlt ? altMarkdown(alt) : written}](${attachmentReference(name)})`,
  );
}

export function insertBlock(
  text: string,
  start: number,
  end: number,
  insert: string,
): string {
  const before = text.slice(0, start);
  const after = text.slice(end);
  const lead =
    before === "" || before.endsWith("\n\n")
      ? ""
      : before.endsWith("\n")
        ? "\n"
        : "\n\n";
  const trail = after.startsWith("\n") ? "\n" : "\n\n";
  return `${before}${lead}${insert}${trail}${after}`;
}

export function refersTo(body: string, name: string): boolean {
  return body.includes(`](${attachmentReference(name)})`);
}

// Image bytes stay out of the markdown, since Markdown caches what it renders
// by its source.
export function previewSource(
  body: string,
  attachments: readonly Attachment[],
): string {
  let source = body;
  for (const { name, previewUrl } of attachments) {
    if (previewUrl !== null) continue;
    source = source.replaceAll(
      new RegExp(
        `!\\[[^\\]]*\\]\\(${escapeRegExp(attachmentReference(name))}\\)`,
        "g",
      ),
      `*${name}*`,
    );
  }
  return source;
}

export function previewImages(
  attachments: readonly Attachment[],
): Record<string, string> {
  return Object.fromEntries(
    attachments.flatMap(({ name, previewUrl }) =>
      previewUrl === null ? [] : [[attachmentReference(name), previewUrl]],
    ),
  );
}

export function withoutReference(body: string, name: string): string {
  const ref = `!\\[[^\\]]*\\]\\(${escapeRegExp(attachmentReference(name))}\\)`;
  return body
    .replace(new RegExp(`(^|\\n)${ref}(?=\\n|$)`, "g"), "$1")
    .replace(new RegExp(` ?${ref}`, "g"), "")
    .replace(/\n{3,}/g, "\n\n")
    .replace(/^\n+/, "");
}

// `alone` says the HTML is nothing but its images, so taking them loses no
// text.
export function linkedImages(
  html: string,
  uriList: string,
): { links: { url: string; alt: string }[]; alone: boolean } {
  const links: { url: string; alt: string }[] = [];
  const add = (url: string, alt: string) => {
    if (
      /^(https?:|data:image\/)/i.test(url) &&
      !links.some((l) => l.url === url)
    ) {
      links.push({ url, alt });
    }
  };
  for (const [tag] of html.matchAll(/<img\b[^>]*>/gi)) {
    const src = attribute(tag, "src");
    if (src) add(src, attribute(tag, "alt") ?? "");
  }
  if (html === "") {
    for (const line of uriList.split(/\r?\n/)) {
      const url = line.trim();
      if (url && !url.startsWith("#") && IMAGE_PATH.test(url)) add(url, "");
    }
  }
  const text = html
    .replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, "")
    .replace(/<[^>]*>/g, "")
    .replace(/&nbsp;/g, " ")
    .trim();
  return { links, alone: text === "" };
}

const IMAGE_PATH = new RegExp(
  `\\.(jpeg|${[
    ...Object.values(ATTACHMENT_IMAGE_EXTENSIONS),
    ...Object.values(ATTACHMENT_VIDEO_EXTENSIONS),
  ].join("|")})(?:[?#]|$)`,
  "i",
);

function attribute(tag: string, name: string): string | null {
  const match = new RegExp(
    `\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`,
    "i",
  ).exec(tag);
  const value = match?.[1] ?? match?.[2] ?? match?.[3];
  return value === undefined ? null : decodeEntities(value);
}

function decodeEntities(text: string): string {
  return text
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

export function dataUrlFile(url: string): File | null {
  const match =
    /^data:(image\/[\w.+-]+)((?:;[\w-]+=[^;,]*)*)(;base64)?,(.*)$/is.exec(url);
  if (!match?.[1] || match[4] === undefined) return null;
  try {
    const bytes = match[3]
      ? Uint8Array.from(atob(match[4]), (c) => c.charCodeAt(0))
      : new TextEncoder().encode(decodeURIComponent(match[4]));
    return new File([bytes], "image", { type: match[1].toLowerCase() });
  } catch {
    return null;
  }
}

export function linkStem(url: string, stems: ReadonlySet<string>): string {
  let last = "";
  try {
    last = decodeURIComponent(
      new URL(url).pathname.split("/").findLast(Boolean) ?? "",
    );
  } catch {
    // An unparsable link keeps the fallback.
  }
  return unique(clean(stemOf(last)).slice(0, 70) || "image", stems);
}

export function uploadingMarkdown(id: string, stem: string): string {
  return `![${uploadingAlt(stem)}](${attachmentReference(id)})`;
}

const uploadingAlt = (stem: string) => `Uploading ${stem}…`;

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
