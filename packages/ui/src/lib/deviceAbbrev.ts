// "Studio Mac" -> SM, "MacBook" -> MA, "Work iMac" -> WI, "Mac (work)" -> MW.
// One rule for every device mark, so two surfaces never abbreviate a machine
// differently.
export function deviceAbbrev(label: string): string {
  const words = label
    .split(/\s+/)
    .map((word) => word.replace(/[^\p{L}\p{N}]/gu, ""))
    .filter((word) => word.length > 0);
  // A label with no letters or digits at all (an emoji, a dash) keeps
  // its first two characters rather than vanishing.
  const [first, second] = words;
  if (first === undefined) return label.trim().slice(0, 2).toUpperCase();
  const abbrev =
    second !== undefined
      ? `${first.charAt(0)}${second.charAt(0)}`
      : first.slice(0, 2);
  return abbrev.toUpperCase();
}
