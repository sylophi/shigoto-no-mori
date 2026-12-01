import {
  MACHINE_FALLBACK_ICON,
  type DeviceShape,
} from "@shigomori/contracts/deviceIcon";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileP = promisify(execFile);

// Apple silicon hw.model is a bare "Mac16,10", so prefer IORegistry
// product-name first.
function deviceShapeFromAppleModel(model: string): DeviceShape | null {
  const normalized = model.replace(/[\s-]/g, "").toLowerCase();
  if (normalized.startsWith("macbook")) return "laptop";
  if (normalized.startsWith("macmini")) return "mini";
  if (normalized.startsWith("macstudio")) return "mini";
  if (normalized.startsWith("imac") || normalized.startsWith("macpro")) {
    return "desktop";
  }
  return null;
}

function appleProductNameOf(ioregOutput: string): string | null {
  const match = /"product-name"\s*=\s*<"([^"]*)">/.exec(ioregOutput);
  const name = match?.[1]?.trim() ?? "";
  return name === "" ? null : name;
}

async function run(file: string, args: readonly string[]): Promise<string> {
  const { stdout } = await execFileP(file, args, { timeout: 2000 });
  return stdout;
}

async function macShape(): Promise<DeviceShape | null> {
  try {
    const name = appleProductNameOf(
      await run("/usr/sbin/ioreg", ["-rd1", "-n", "product"]),
    );
    const shape = name === null ? null : deviceShapeFromAppleModel(name);
    if (shape !== null) return shape;
  } catch {
    // Fall through to the identifier.
  }
  try {
    return deviceShapeFromAppleModel(
      (await run("/usr/sbin/sysctl", ["-n", "hw.model"])).trim(),
    );
  } catch {
    return null;
  }
}

export async function detectDesktopDeviceShape(): Promise<DeviceShape> {
  return (await macShape()) ?? MACHINE_FALLBACK_ICON;
}
