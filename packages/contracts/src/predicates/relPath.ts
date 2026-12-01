// Every consumer joins the path to a root or hands it to git, so a drive
// (`C:x`) or a leading "\" stays inside. A segment of dots and trailing
// spaces (`.. `, `...`) is refused on every OS: Windows reads it as "..",
// and a synced config may land on any device.
export function isSafeRelPath(p: string): boolean {
  return (
    !p.startsWith("/") &&
    !p.split(/[\\/]/).some((segment) => /^\.\.[. ]*$/.test(segment)) &&
    !p.includes("\0")
  );
}
