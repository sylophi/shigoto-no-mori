import {
  Apple,
  Bird,
  Bug,
  Cat,
  Cherry,
  Cloud,
  Clover,
  Coffee,
  Dog,
  Fish,
  Flame,
  Flower,
  Gamepad2,
  Ghost,
  Globe,
  Heart,
  Laptop,
  Leaf,
  Monitor,
  Moon,
  Mountain,
  Rabbit,
  Rocket,
  Server,
  Smartphone,
  Snail,
  Sprout,
  Squirrel,
  Star,
  Sun,
  Tablet,
  TreePine,
  Turtle,
  Zap,
  type LucideProps,
} from "lucide-react";
import type { ComponentType } from "react";
import type { DeviceIcon } from "@shigomori/contracts/deviceIcon";
import {
  StatusDot,
  TONE_PILL,
  type StatusTone,
} from "../../primitives/status-dot.tsx";
import { cn } from "../../lib/utils.ts";

// lucide has no small box (a Mac mini, a NUC), so this one is drawn in its
// style.
function Mini({ className, ...props }: LucideProps) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={cn("lucide", className)}
      {...props}
    >
      <rect x="3" y="8" width="18" height="8" rx="2" />
      <path d="M7 12h.01" />
      <path d="M6 20h12" />
    </svg>
  );
}

const GLYPH: Record<DeviceIcon, ComponentType<LucideProps>> = {
  laptop: Laptop,
  desktop: Monitor,
  mini: Mini,
  server: Server,
  phone: Smartphone,
  tablet: Tablet,
  browser: Globe,
  leaf: Leaf,
  sprout: Sprout,
  flower: Flower,
  clover: Clover,
  pine: TreePine,
  mountain: Mountain,
  cloud: Cloud,
  zap: Zap,
  apple: Apple,
  cherry: Cherry,
  cat: Cat,
  dog: Dog,
  rabbit: Rabbit,
  squirrel: Squirrel,
  turtle: Turtle,
  snail: Snail,
  fish: Fish,
  bird: Bird,
  bug: Bug,
  star: Star,
  moon: Moon,
  sun: Sun,
  flame: Flame,
  heart: Heart,
  ghost: Ghost,
  rocket: Rocket,
  coffee: Coffee,
  gamepad: Gamepad2,
};

export function DeviceGlyphView({
  icon,
  className,
  ...props
}: { icon: DeviceIcon } & LucideProps) {
  const Glyph = GLYPH[icon];
  return <Glyph aria-hidden className={cn("shrink-0", className)} {...props} />;
}

export function DeviceLeadView({
  icon,
  tone,
  size = "sm",
}: {
  icon: DeviceIcon;
  tone?: StatusTone | null;
  size?: "xs" | "sm";
}) {
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center",
        size === "xs" ? "gap-1" : "gap-1.5",
      )}
    >
      {tone && <StatusDot tone={tone} />}
      <DeviceGlyphView
        icon={icon}
        className={size === "xs" ? "size-3" : "size-3.5"}
      />
    </span>
  );
}

// Through the shared TONE_PILL table, so a mark and a dot can never disagree.
export function DeviceMarkView({
  icon,
  tone,
  size = "sm",
}: {
  icon: DeviceIcon;
  tone: StatusTone;
  size?: "sm" | "lg";
}) {
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center justify-center select-none",
        size === "sm" ? "size-4 rounded" : "size-9 rounded-lg",
        TONE_PILL[tone],
      )}
    >
      <DeviceGlyphView
        icon={icon}
        className={size === "sm" ? "size-3" : "size-5"}
      />
    </span>
  );
}
