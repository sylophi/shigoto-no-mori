// An image from anywhere else would tell its author who read the text and
// when. One on a project's remote's host is read by the project's device
// instead (projects:remoteImage).
export const GITHUB_IMAGE_HOSTS: readonly string[] = [
  "github.com",
  "githubusercontent.com",
];

// A data: URL, which loads nothing, passes too.
export function isAllowedImage(src: string, hosts: readonly string[]): boolean {
  let url: URL;
  try {
    url = new URL(src);
  } catch {
    return false;
  }
  if (url.protocol === "data:") return true;
  if (url.protocol !== "https:") return false;
  const host = url.hostname.toLowerCase();
  return hosts.some(
    (allowed) => host === allowed || host.endsWith(`.${allowed}`),
  );
}
