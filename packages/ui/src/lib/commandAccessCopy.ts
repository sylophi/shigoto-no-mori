// `deviceLabel` is how the caller names the machine: "MacBook", "it", "this
// device".
export function peerReadOnlyNote(deviceLabel: string): string {
  return `Read-only until ${allowsControl(deviceLabel)}.`;
}

export function peerFilesHiddenNote(deviceLabel: string): string {
  return `Files stay hidden until ${allowsControl(deviceLabel)}.`;
}

export function peerOutputHiddenNote(deviceLabel: string): string {
  return `Output stays hidden until ${allowsControl(deviceLabel)}.`;
}

export function peerTerminalsHiddenNote(deviceLabel: string): string {
  return `Terminals stay hidden until ${allowsControl(deviceLabel)}.`;
}

export function mirrorPausedUntil(
  deviceLabel: string,
  off: CopySwitchOff,
): string {
  return `until ${off === "control" ? allowsControl(deviceLabel) : sharesData(deviceLabel)}`;
}

export type CopySwitchOff = "control" | "sharing";

type Switches = {
  readonly acceptsCommands?: boolean;
  readonly sharing?: boolean;
};

// Sharing first, as "Mirror here" names them. A switch not read yet counts as
// on.
export function copySwitchOff(copy: {
  readonly here: boolean;
  readonly own: Switches;
  readonly peer: Switches;
}): CopySwitchOff | undefined {
  const switches = copy.here ? copy.own : copy.peer;
  if (switches.sharing === false) return "sharing";
  return switches.acceptsCommands === false ? "control" : undefined;
}

function allowsControl(deviceLabel: string): string {
  return `${deviceLabel} turns on “Allow control from other devices” on its account page`;
}

function sharesData(deviceLabel: string): string {
  return `${deviceLabel} turns on “Share with other devices” on its account page`;
}

// For the UI only. The peer's direct listener enforces the switch on every call
// regardless.
export interface CommandAccess {
  granted: boolean;
  isLoading: boolean;
  // Assumes granted until the verdict is in, rather than flash a disabled
  // control.
  canCommand: boolean;
}
