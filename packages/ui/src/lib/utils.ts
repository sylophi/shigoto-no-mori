import type { CSSProperties } from "react";
import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

// A non-standard property React's CSSProperties doesn't model. The camelCase form avoids
// React's dev-mode "unsupported style property" warning.
export function dragRegion(value: "drag" | "no-drag"): CSSProperties {
  return { ["WebkitAppRegion" as never]: value };
}

export function assertNever(value: never): never {
  throw new Error(`Unreachable: ${JSON.stringify(value)}`);
}
