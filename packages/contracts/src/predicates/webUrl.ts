// file:, javascript: and custom app schemes could launch local apps or files
// from a crafted href.
export function isWebUrl(url: string): boolean {
  try {
    const protocol = new URL(url).protocol;
    return protocol === "http:" || protocol === "https:";
  } catch {
    return false;
  }
}
