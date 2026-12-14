import { S_IFLNK, S_IFMT, S_IFREG } from "./NativeFs.ts";

// Each field truncated to the 32 bits the index stores, as git does.
export type IndexStat = {
  readonly ctimeSec: number;
  readonly ctimeNsec: number;
  readonly mtimeSec: number;
  readonly mtimeNsec: number;
  readonly dev: number;
  readonly ino: number;
  readonly mode: number;
  readonly uid: number;
  readonly gid: number;
  readonly size: number;
};

const NO_STAT: IndexStat = {
  ctimeSec: 0,
  ctimeNsec: 0,
  mtimeSec: 0,
  mtimeNsec: 0,
  dev: 0,
  ino: 0,
  mode: 0,
  uid: 0,
  gid: 0,
  size: 0,
};

const u32 = (value: number) => Number(BigInt.asUintN(32, BigInt(value)));

export const indexStatOf = (st: {
  readonly ctimeSec: number;
  readonly ctimeNsec: number;
  readonly mtimeSec: number;
  readonly mtimeNsec: number;
  readonly dev: number;
  readonly ino: number;
  readonly mode: number;
  readonly uid: number;
  readonly gid: number;
  readonly size: number;
}): IndexStat => ({
  ctimeSec: u32(st.ctimeSec),
  ctimeNsec: u32(st.ctimeNsec),
  mtimeSec: u32(st.mtimeSec),
  mtimeNsec: u32(st.mtimeNsec),
  dev: u32(st.dev),
  ino: u32(st.ino),
  mode: u32(st.mode),
  uid: u32(st.uid),
  gid: u32(st.gid),
  size: u32(st.size),
});

// The default core.checkStat's fields, but the mode (matchesMode).
export const sameFile = (a: IndexStat, b: IndexStat) =>
  a.ctimeSec === b.ctimeSec &&
  a.ctimeNsec === b.ctimeNsec &&
  a.mtimeSec === b.mtimeSec &&
  a.mtimeNsec === b.mtimeNsec &&
  a.dev === b.dev &&
  a.ino === b.ino &&
  a.uid === b.uid &&
  a.gid === b.gid &&
  a.size === b.size;

export const matchesMode = (st: IndexStat, mode: number) => {
  switch (mode) {
    case 0o120000:
      return (st.mode & S_IFMT) === S_IFLNK;
    case 0o100755:
      return (st.mode & S_IFMT) === S_IFREG && (st.mode & 0o100) !== 0;
    case 0o100644:
      return (st.mode & S_IFMT) === S_IFREG && (st.mode & 0o100) === 0;
  }
  return false;
};

// What a source file has to carry for its clone to pass as checked out.
export const checkedOutPerm = (st: IndexStat, mode: number, umask: number) => {
  switch (mode) {
    case 0o100644:
      return (st.mode & 0o7777) === (0o666 & ~umask);
    case 0o100755:
      return (st.mode & 0o7777) === (0o777 & ~umask);
  }
  // A symlink's own bits mean nothing.
  return true;
};

export const olderThan = (
  sec: number,
  nsec: number,
  thanSec: number,
  thanNsec: number,
) => sec < thanSec || (sec === thanSec && nsec < thanNsec);

export function* ancestors(path: string): Generator<string> {
  let dir = path.replace(/\/$/, "");
  for (;;) {
    const cut = dir.lastIndexOf("/");
    if (cut < 0) return;
    dir = dir.slice(0, cut);
    yield dir;
  }
}

export type TreeEntry = {
  readonly mode: number;
  readonly oid: string;
  readonly path: string;
};

export type SourceEntry = TreeEntry & {
  readonly stage: number;
  readonly flags: string;
  readonly stat: IndexStat;
};

// `git ls-tree -r -z`: "<mode> <type> <oid>\t<path>" records.
export function parseLsTree(out: string): TreeEntry[] {
  const entries: TreeEntry[] = [];
  for (const record of out.split("\0")) {
    if (record === "") continue;
    const tab = record.indexOf("\t");
    const fields = tab < 0 ? [] : record.slice(0, tab).trim().split(/\s+/);
    if (tab < 0 || fields.length !== 3) {
      throw new Error(`unexpected ls-tree record ${JSON.stringify(record)}`);
    }
    entries.push({
      mode: Number.parseInt(fields[0] ?? "", 8),
      oid: fields[2] ?? "",
      path: record.slice(tab + 1),
    });
  }
  return entries;
}

// `git ls-files -s -z --debug`: each "<mode> <oid> <stage>\t<path>\0"
// header followed by five newline-terminated stat lines.
export function parseLsFilesDebug(out: string): SourceEntry[] {
  const entries: SourceEntry[] = [];
  let offset = 0;
  const len = out.length;
  while (offset < len) {
    const nul = out.indexOf("\0", offset);
    if (nul < 0) {
      throw new Error(
        `unterminated ls-files record ${JSON.stringify(out.slice(offset))}`,
      );
    }
    const header = out.slice(offset, nul);
    offset = nul + 1;
    const tab = header.indexOf("\t");
    const fields = tab < 0 ? [] : header.slice(0, tab).trim().split(/\s+/);
    if (tab < 0 || fields.length !== 3) {
      throw new Error(`unexpected ls-files record ${JSON.stringify(header)}`);
    }
    const path = header.slice(tab + 1);
    const values = new Map<string, string>();
    for (let line = 0; line < 5; line++) {
      const newline = out.indexOf("\n", offset);
      if (newline < 0) {
        throw new Error(`short stat block for ${JSON.stringify(path)}`);
      }
      for (const field of out.slice(offset, newline).trim().split("\t")) {
        const cut = field.indexOf(": ");
        if (cut >= 0) values.set(field.slice(0, cut), field.slice(cut + 2));
      }
      offset = newline + 1;
    }
    const number = (text: string | undefined) => {
      if (text === undefined || !/^\d+$/.test(text)) {
        throw new Error(
          `bad stat value ${JSON.stringify(text)} for ${JSON.stringify(path)}`,
        );
      }
      return Number(text);
    };
    const pair = (text: string | undefined) => {
      const [a, b] = (text ?? "").split(":");
      return [number(a), number(b)] as const;
    };
    const [ctimeSec, ctimeNsec] = pair(values.get("ctime"));
    const [mtimeSec, mtimeNsec] = pair(values.get("mtime"));
    entries.push({
      mode: Number.parseInt(fields[0] ?? "", 8),
      oid: fields[1] ?? "",
      stage: number(fields[2]),
      path,
      flags: values.get("flags") ?? "",
      stat: {
        ctimeSec,
        ctimeNsec,
        mtimeSec,
        mtimeNsec,
        dev: number(values.get("dev")),
        ino: number(values.get("ino")),
        mode: 0,
        uid: number(values.get("uid")),
        gid: number(values.get("gid")),
        size: number(values.get("size")),
      },
    });
  }
  return entries;
}

// A conflict stage, assume-unchanged, intent-to-add or skip-worktree
// means the entry isn't a plain record of a file on disk. The other bits
// (fsmonitor's mark, name hashing) say nothing about the file.
export const ordinaryIndexFlags = (flags: string) => {
  if (!/^[0-9a-fA-F]+$/.test(flags)) return false;
  const stage = 0x3000n;
  const assumeValid = 0x8000n;
  const intentToAdd = 1n << 29n;
  const skipWorktree = 1n << 30n;
  return (
    (BigInt(`0x${flags}`) &
      (stage | assumeValid | intentToAdd | skipWorktree)) ===
    0n
  );
};

export const isAscii = (text: string) => {
  for (let i = 0; i < text.length; i++) {
    if (text.charCodeAt(i) >= 0x80) return false;
  }
  return true;
};

export const CONVERSION_ATTRS = [
  "filter",
  "ident",
  "working-tree-encoding",
  "text",
  "eol",
  "crlf",
] as const;

export type CheckoutConfig = {
  readonly autocrlf: "true" | "input" | "false";
  // Native spelled out as the line ending git on this OS writes for it.
  readonly eol: "lf" | "crlf";
  readonly symlinks: boolean;
};

export const checkoutConfigEntries = (config: CheckoutConfig) => ({
  "core.autocrlf": config.autocrlf,
  "core.eol": config.eol,
  "core.symlinks": String(config.symlinks),
});

// Paths whose checkout isn't a plain copy of the blob. From
// `check-attr -z`: path, attribute, value triples.
export function checkoutConverts(
  attrOut: string,
  config: CheckoutConfig,
): Set<string> {
  const fields = attrOut.split("\0");
  const converted = new Set<string>();
  const crlfByDefault = config.autocrlf === "true" || config.eol === "crlf";
  for (let i = 0; i + 2 < fields.length; i += 3) {
    const path = fields[i] ?? "";
    const attr = fields[i + 1];
    const value = fields[i + 2];
    const specified = value !== "unspecified" && value !== "unset";
    switch (attr) {
      case "filter":
      case "ident":
      case "working-tree-encoding":
        if (specified) converted.add(path);
        break;
      case "crlf":
        // Set, unset (-crlf, binary) or "input": any says text or not.
        if (value !== "unspecified") converted.add(path);
        break;
      case "eol":
        if (value === "crlf") converted.add(path);
        break;
      case "text":
        if (crlfByDefault && value !== "unset") converted.add(path);
        break;
    }
  }
  return converted;
}

export const verifiedRecord = (oid: string, st: IndexStat) =>
  `${oid} ${st.ctimeSec}.${st.ctimeNsec} ${st.mtimeSec}.${st.mtimeNsec} ${st.dev} ${st.ino} ${st.size}`;

const encoder = new TextEncoder();

export const blobBytes = (content: Uint8Array): Uint8Array =>
  Buffer.concat([encoder.encode(`blob ${content.length}\0`), content]);

const hexBytes = (hex: string): Uint8Array | undefined =>
  /^(?:[0-9a-f]{2})+$/.test(hex) ? Buffer.from(hex, "hex") : undefined;

// No extensions: git adds what it wants on its next write. A zero stat
// reads as changed until checkout-index fills it in. The trailing
// checksum is the caller's.
export function indexBody(
  entries: ReadonlyArray<TreeEntry>,
  stats: ReadonlyMap<string, IndexStat>,
): Uint8Array {
  // By the bytes of their paths, as git sorts them.
  const named = entries.map((entry) => ({
    entry,
    name: encoder.encode(entry.path),
  }));
  named.sort((a, b) => Buffer.compare(a.name, b.name));
  const chunks: Uint8Array[] = [];
  const header = new DataView(new ArrayBuffer(12));
  header.setUint32(0, 0x44495243); // "DIRC"
  header.setUint32(4, 2);
  header.setUint32(8, named.length);
  chunks.push(new Uint8Array(header.buffer));
  for (const { entry, name } of named) {
    const st = stats.get(entry.path) ?? NO_STAT;
    const oid = hexBytes(entry.oid);
    if (oid === undefined || oid.length !== 20) {
      throw new Error(`bad object id ${entry.oid} for ${entry.path}`);
    }
    const fixed = 40 + oid.length + 2 + name.length;
    // NUL-padded to a multiple of eight, with at least one NUL.
    const record = new Uint8Array(fixed + (8 - (fixed % 8)));
    const view = new DataView(record.buffer);
    view.setUint32(0, st.ctimeSec);
    view.setUint32(4, st.ctimeNsec);
    view.setUint32(8, st.mtimeSec);
    view.setUint32(12, st.mtimeNsec);
    view.setUint32(16, st.dev);
    view.setUint32(20, st.ino);
    view.setUint32(24, entry.mode);
    view.setUint32(28, st.uid);
    view.setUint32(32, st.gid);
    view.setUint32(36, st.size);
    record.set(oid, 40);
    view.setUint16(40 + oid.length, Math.min(name.length, 0xfff));
    record.set(name, 40 + oid.length + 2);
    chunks.push(record);
  }
  return Buffer.concat(chunks);
}
