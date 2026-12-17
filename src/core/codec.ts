/**
 * Compact binary wire format.
 *
 * Layout: magic, type, body, 32-bit FNV-1a checksum. Strings are interned per
 * message. Consecutive typing by one author becomes a single run, so a pasted
 * paragraph costs roughly one byte per character instead of one record each.
 */
import { compareIds, type Id, type Op, type Value, type Version } from "./types";

const MAGIC = 0xc5;
const encoder = new TextEncoder(), decoder = new TextDecoder("utf-8", { fatal: true });

export type Message = { type: "version"; version: Version } | { type: "ops"; ops: Op[] };

function checksum(bytes: Uint8Array) {
  let h = 0x811c9dc5;
  for (const b of bytes) h = Math.imul(h ^ b, 0x01000193);
  return h >>> 0;
}

class Writer {
  private out: number[] = [];
  private names = new Map<string, number>();
  byte(b: number) { this.out.push(b); }
  uint(n: number) {
    while (n >= 128) { this.out.push((n % 128) | 128); n = Math.floor(n / 128); }
    this.out.push(n);
  }
  string(s: string) {
    const bytes = encoder.encode(s);
    this.uint(bytes.length);
    for (const b of bytes) this.out.push(b);
  }
  name(s: string) {
    const known = this.names.get(s);
    if (known !== undefined) return this.uint(known + 1);
    this.names.set(s, this.names.size);
    this.uint(0);
    this.string(s);
  }
  id(id: Id) { this.uint(id.c); this.name(id.r); }
  version(v: Version) {
    const entries = Object.entries(v);
    this.uint(entries.length);
    for (const [r, n] of entries) { this.name(r); this.uint(n); }
  }
  finish() {
    const sum = checksum(Uint8Array.from(this.out));
    return Uint8Array.from([...this.out, sum >>> 24, (sum >>> 16) & 255, (sum >>> 8) & 255, sum & 255]);
  }
}

class Reader {
  private at = 0;
  private names: string[] = [];
  constructor(private bytes: Uint8Array) {}
  get done() { return this.at === this.bytes.length; }
  byte() {
    if (this.done) throw new Error("Message ended early");
    return this.bytes[this.at++]!;
  }
  uint() {
    let n = 0, unit = 1;
    for (;;) {
      const b = this.byte();
      n += (b & 127) * unit;
      if (!Number.isSafeInteger(n)) throw new Error("Integer is too large");
      if (b < 128) return n;
      unit *= 128;
    }
  }
  string() {
    const length = this.uint();
    if (length > this.bytes.length - this.at) throw new Error("Message ended early");
    return decoder.decode(this.bytes.subarray(this.at, (this.at += length)));
  }
  name() {
    const i = this.uint();
    if (i === 0) { const s = this.string(); this.names.push(s); return s; }
    const s = this.names[i - 1];
    if (s === undefined) throw new Error("Unknown name reference");
    return s;
  }
  id(): Id { return { c: this.uint(), r: this.name() }; }
  version(): Version {
    const entries: [string, number][] = [];
    for (let n = this.uint(); n > 0; n--) entries.push([this.name(), this.uint()]);
    return Object.fromEntries(entries);
  }
}

const extendsRun = (a: Op, b: Op | undefined) =>
  a.kind === "insert" && b?.kind === "insert" && b.id.r === a.id.r && b.seq === a.seq + 1 &&
  b.id.c === a.id.c + 1 && b.origin !== null && compareIds(b.origin, a.id) === 0;

export function encode(m: Message): Uint8Array {
  const w = new Writer();
  w.byte(MAGIC);
  if (m.type === "version") { w.byte(0); w.version(m.version); return w.finish(); }
  w.byte(1);
  for (let i = 0; i < m.ops.length; i++) {
    const op = m.ops[i]!;
    w.byte({ insert: 0, delete: 1, set: 2, remove: 3 }[op.kind]);
    w.id(op.id);
    w.uint(op.seq);
    if (op.kind === "insert") {
      let run = op.char;
      while (extendsRun(m.ops[i]!, m.ops[i + 1])) run += (m.ops[++i] as typeof op).char;
      w.byte(op.origin ? 1 : 0);
      if (op.origin) w.id(op.origin);
      w.string(run);
    } else if (op.kind === "delete") w.id(op.target);
    else if (op.kind === "set") { w.name(op.row); w.name(op.col); w.string(JSON.stringify(op.value)); }
    else { w.name(op.row); w.version(op.seen); }
  }
  return w.finish();
}

function parseValue(json: string): Value {
  const v: unknown = JSON.parse(json);
  if (v !== null && typeof v === "object") throw new Error("Cell values must be scalars");
  return v as Value;
}

/** Throws on truncated, corrupted or malformed input. */
export function decode(bytes: Uint8Array): Message {
  if (bytes.length < 6) throw new Error("Message ended early");
  const body = bytes.subarray(0, -4), tail = bytes.subarray(-4);
  if (checksum(body) !== ((tail[0]! << 24) | (tail[1]! << 16) | (tail[2]! << 8) | tail[3]!) >>> 0) throw new Error("Checksum mismatch");
  const r = new Reader(body);
  if (r.byte() !== MAGIC) throw new Error("Not a causal-sync message");
  const type = r.byte();
  if (type === 0) return { type: "version", version: r.version() };
  if (type !== 1) throw new Error("Unknown message type");
  const ops: Op[] = [];
  while (!r.done) {
    const kind = r.byte(), id = r.id(), seq = r.uint();
    if (kind === 0) {
      let origin = r.byte() ? r.id() : null, n = 0;
      for (const char of r.string()) {
        const here = { c: id.c + n, r: id.r };
        ops.push({ kind: "insert", id: here, seq: seq + n, origin, char });
        origin = here;
        n++;
      }
    } else if (kind === 1) ops.push({ kind: "delete", id, seq, target: r.id() });
    else if (kind === 2) ops.push({ kind: "set", id, seq, row: r.name(), col: r.name(), value: parseValue(r.string()) });
    else if (kind === 3) ops.push({ kind: "remove", id, seq, row: r.name(), seen: r.version() });
    else throw new Error("Unknown operation");
  }
  return { type: "ops", ops };
}
