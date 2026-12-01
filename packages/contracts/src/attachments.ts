import {
  ATTACHMENT_IMAGE_EXTENSIONS,
  ATTACHMENT_VIDEO_EXTENSIONS,
  MAX_ATTACHMENT_IMAGE_BYTES,
  MAX_ATTACHMENT_VIDEO_BYTES,
} from "./schemas/pullRequest.ts";

// gh's --attach finds where an uploaded file goes by this reference.
export const attachmentReference = (name: string) => `./${name}`;

// "" for a type gh won't upload.
export function attachmentExtension(type: string): string {
  if (Object.hasOwn(ATTACHMENT_IMAGE_EXTENSIONS, type)) {
    return ATTACHMENT_IMAGE_EXTENSIONS[type] ?? "";
  }
  if (Object.hasOwn(ATTACHMENT_VIDEO_EXTENSIONS, type)) {
    return ATTACHMENT_VIDEO_EXTENSIONS[type] ?? "";
  }
  return "";
}

export function attachmentTypeOfName(name: string): string {
  const dot = name.lastIndexOf(".");
  if (dot === -1) return "";
  const ext = name.slice(dot + 1).toLowerCase();
  const byExtension = (types: Readonly<Record<string, string>>) =>
    Object.keys(types).find((type) => types[type] === ext);
  return (
    byExtension(ATTACHMENT_IMAGE_EXTENSIONS) ??
    byExtension(ATTACHMENT_VIDEO_EXTENSIONS) ??
    ""
  );
}

// With no size yet (a link whose body hasn't come), only its type is checked.
export function attachmentRefusal(file: {
  name: string;
  type: string;
  size?: number;
}): string | null {
  const video = Object.hasOwn(ATTACHMENT_VIDEO_EXTENSIONS, file.type);
  if (!video && !Object.hasOwn(ATTACHMENT_IMAGE_EXTENSIONS, file.type)) {
    return `Only images and videos can be attached, and ${file.name} is neither`;
  }
  if (file.size === undefined) return null;
  if (file.size === 0) return `${file.name} is empty`;
  const max = video ? MAX_ATTACHMENT_VIDEO_BYTES : MAX_ATTACHMENT_IMAGE_BYTES;
  if (file.size > max) {
    return `${file.name} is over the ${max / 1024 / 1024} MB GitHub takes`;
  }
  return null;
}
