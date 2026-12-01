import type { CSSProperties } from "react";
import { cn } from "../../lib/utils.ts";

// `size` is in desktop pixels on the spacing scale (24 draws like size-6),
// so it grows on a phone like the size-* utilities.
export function VillagerIconView({
  src,
  size,
  alt = "",
  className,
}: {
  src: string | null;
  size?: number;
  alt?: string;
  className?: string;
}) {
  if (src === null) return null;
  const edge = `calc(var(--spacing) * ${(size ?? 0) / 4})`;
  const box: CSSProperties | undefined =
    size === undefined ? undefined : { width: edge, height: edge };
  return (
    <img
      data-slot="villager-icon"
      src={src}
      alt={alt}
      width={size}
      height={size}
      draggable={false}
      decoding="async"
      className={cn(
        "shrink-0 object-contain select-none",
        size === undefined && "size-6",
        className,
      )}
      style={box}
    />
  );
}
