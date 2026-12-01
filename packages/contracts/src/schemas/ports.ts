import * as Schema from "effect/Schema";

export const PortNumberSchema = Schema.Int.check(
  Schema.isBetween({ minimum: 1, maximum: 65535 }),
);

export const PORT_LABEL_MAX = 32;
// Small enough that the section stays a glanceable list.
export const MAX_CUSTOM_PORTS = 16;

export const CustomPortSchema = Schema.Struct({
  port: PortNumberSchema,
  label: Schema.optional(
    Schema.Trim.check(Schema.isBetweenLength(1, PORT_LABEL_MAX)),
  ),
});
export type CustomPort = typeof CustomPortSchema.Type;

// A worktree's custom ports with a patch applied: one entry a number,
// the last one given, each taking the place of the entry on its number,
// or else of one removed (an edit that changed the number), or else
// going at the end.
export function patchedPorts(
  stored: ReadonlyArray<CustomPort>,
  patch: {
    readonly remove?: ReadonlyArray<number> | undefined;
    readonly put?: ReadonlyArray<CustomPort> | undefined;
  },
): CustomPort[] {
  const put = new Map((patch.put ?? []).map((entry) => [entry.port, entry]));
  const removed = new Set(patch.remove ?? []);
  const numbers = new Set(stored.map(({ port }) => port));
  const strays = [...put.values()].filter(({ port }) => !numbers.has(port));
  const next: CustomPort[] = [];
  for (const entry of stored) {
    const replacing = put.get(entry.port);
    if (replacing !== undefined) next.push(replacing);
    else if (!removed.has(entry.port)) next.push(entry);
    else {
      const stray = strays.shift();
      if (stray !== undefined) next.push(stray);
    }
  }
  next.push(...strays);
  return next;
}

const WorktreePortSourceSchema = Schema.Literals(["pool", "custom"]);

// Each probed once on the host's own loopback.
const WorktreePortSchema = Schema.Struct({
  port: PortNumberSchema,
  label: Schema.optional(Schema.String),
  source: WorktreePortSourceSchema,
  listening: Schema.Boolean,
});
export type WorktreePort = typeof WorktreePortSchema.Type;

export const WorktreePortsResultSchema = Schema.Struct({
  ports: Schema.Array(WorktreePortSchema),
});
export type WorktreePortsResult = typeof WorktreePortsResultSchema.Type;

const isPortNumber = Schema.is(PortNumberSchema);

export function parsePortNumber(raw: string): number | undefined {
  const port = Number(raw);
  return isPortNumber(port) ? port : undefined;
}

export function digitsOnly(raw: string): string {
  return raw.replace(/[^0-9]/g, "");
}
