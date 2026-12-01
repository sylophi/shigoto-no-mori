// Colibrii's tunnel writes cloudflared.pid: the pid on its first line, its
// start time on the next.
import { atoi } from "./doctorParse.ts";

export const TUNNEL_PID_FILE = "cloudflared.pid";

export const readTunnelPid = (raw: string): number | undefined =>
  atoi(raw.split("\n", 1)[0]?.trim() ?? "");
