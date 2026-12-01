// The plural is the singular plus "s" unless given ("is", "are").
export function plural(
  count: number,
  singular: string,
  many = `${singular}s`,
): string {
  return count === 1 ? singular : many;
}

export function pluralize(
  count: number,
  singular: string,
  many = `${singular}s`,
): string {
  return `${count} ${plural(count, singular, many)}`;
}

// "a", "a and b", "a, b and c".
export function listed(parts: readonly string[]): string {
  if (parts.length < 2) return parts[0] ?? "";
  return `${parts.slice(0, -1).join(", ")} and ${parts.at(-1) ?? ""}`;
}

// A search that finds nothing, in a list of these: "No branches match."
export function noMatch(nounPlural: string): string {
  return `No ${nounPlural} match.`;
}

export function capitalized(words: string): string {
  return words.charAt(0).toUpperCase() + words.slice(1);
}
