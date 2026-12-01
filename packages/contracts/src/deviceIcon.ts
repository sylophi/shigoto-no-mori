// The hub stores a device's icon beside its name, and every surface draws from this one
// catalog so the set cannot drift. Pure: no node, no DOM.
import * as Schema from "effect/Schema";
import { WEB_PLATFORM } from "./platform.ts";

export const DEVICE_SHAPES = [
  "laptop",
  "desktop",
  "mini",
  "server",
  "phone",
  "tablet",
  "browser",
] as const;

export const DEVICE_MARKS = [
  "leaf",
  "sprout",
  "flower",
  "clover",
  "pine",
  "mountain",
  "cloud",
  "zap",
  "apple",
  "cherry",
  "cat",
  "dog",
  "rabbit",
  "squirrel",
  "turtle",
  "snail",
  "fish",
  "bird",
  "bug",
  "star",
  "moon",
  "sun",
  "flame",
  "heart",
  "ghost",
  "rocket",
  "coffee",
  "gamepad",
] as const;

export const DEVICE_ICONS = [...DEVICE_SHAPES, ...DEVICE_MARKS] as const;

export type DeviceShape = (typeof DEVICE_SHAPES)[number];
export type DeviceIcon = DeviceShape | (typeof DEVICE_MARKS)[number];

export const DeviceIconSchema = Schema.Literals(DEVICE_ICONS);

export const DEVICE_ICON_LABELS: Record<DeviceIcon, string> = {
  laptop: "Laptop",
  desktop: "Desktop",
  mini: "Mini",
  server: "Server",
  phone: "Phone",
  tablet: "Tablet",
  browser: "Browser",
  leaf: "Leaf",
  sprout: "Sprout",
  flower: "Flower",
  clover: "Clover",
  pine: "Pine",
  mountain: "Mountain",
  cloud: "Cloud",
  zap: "Lightning",
  apple: "Apple",
  cherry: "Cherry",
  cat: "Cat",
  dog: "Dog",
  rabbit: "Rabbit",
  squirrel: "Squirrel",
  turtle: "Turtle",
  snail: "Snail",
  fish: "Fish",
  bird: "Bird",
  bug: "Bug",
  star: "Star",
  moon: "Moon",
  sun: "Sun",
  flame: "Flame",
  heart: "Heart",
  ghost: "Ghost",
  rocket: "Rocket",
  coffee: "Coffee",
  gamepad: "Gamepad",
};

export const isDeviceIcon = Schema.is(DeviceIconSchema);

// The one literal, so every fallback lands on the same glyph.
export const MACHINE_FALLBACK_ICON: DeviceShape = "desktop";

// For an icon this build does not know (a newer build's pick).
export function fallbackDeviceIcon(platform: string): DeviceShape {
  return platform === WEB_PLATFORM ? "browser" : MACHINE_FALLBACK_ICON;
}
