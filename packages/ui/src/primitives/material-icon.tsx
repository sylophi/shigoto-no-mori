import { cn } from "../lib/utils.ts";
import {
  iconManifestStore,
  iconUrl,
  resolveFileIcon,
  resolveFolderIcon,
} from "../lib/materialIcons.ts";
import { useExternalStore } from "../lib/externalStore.ts";

interface MaterialIconProps {
  name: string;
  kind: "file" | "folder";
  expanded?: boolean;
  className?: string;
}

export function MaterialIcon({
  name,
  kind,
  expanded = false,
  className,
}: MaterialIconProps) {
  const manifest = useExternalStore(iconManifestStore);
  // Held empty until the manifest loads, so no wrong icon flashes.
  if (manifest === null) {
    return <span aria-hidden className={cn("size-4 shrink-0", className)} />;
  }
  const iconFor = (light: boolean) =>
    kind === "file"
      ? resolveFileIcon(manifest, name, light)
      : resolveFolderIcon(manifest, name, expanded);
  const dark = iconFor(false);
  const light = iconFor(true);
  // The theme is read by CSS so the icon needs no hook of the app's.
  if (light === dark) return <IconImage name={dark} className={className} />;
  return (
    <>
      <IconImage name={light} className={cn("dark:hidden", className)} />
      <IconImage name={dark} className={cn("hidden dark:inline", className)} />
    </>
  );
}

function IconImage({ name, className }: { name: string; className?: string }) {
  return (
    <img
      src={iconUrl(name)}
      alt=""
      draggable={false}
      className={cn("size-4 shrink-0 select-none", className)}
    />
  );
}
