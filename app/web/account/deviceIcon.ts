import type { DeviceShape } from "@shigomori/contracts/deviceIcon";

export function defaultWebDeviceShape(): DeviceShape {
  const { userAgent } = navigator;
  if (/iPad/.test(userAgent)) return "tablet";
  if (/iPhone/.test(userAgent)) return "phone";
  // Android phones carry "Mobile" in the UA and tablets leave it out.
  if (/Android/.test(userAgent)) {
    return /Mobile/.test(userAgent) ? "phone" : "tablet";
  }
  return "browser";
}
