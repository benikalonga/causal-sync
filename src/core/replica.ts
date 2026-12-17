import { TableCrdt } from "./table";
import { TextCrdt } from "./text";
import { keyOf, type Id, type Op, type Value, type Version } from "./types";

type Body<T = Op> = T extends Op ? Omit<T, "id" | "seq"> : never;

/** One peer: local edits, remote delivery and the log that feeds other peers. */
export class Replica {
  readonly text = new TextCrdt();
  readonly table = new TableCrdt();
  private clock = 0;
  private log = new Map<string, Op[]>();
  private waiting = new Map<string, Op>();

  constructor(readonly name: string) {
    if (!name) throw new Error("A replica needs a name");
  }

  /** Rebuilds a replica from its own saved log. The log must be complete. */
  static restore(name: string, ops: Op[]) {
    const r = new Replica(name);
    r.receive(ops);
    if (r.waiting.size) throw new Error("Saved log has gaps");
    return r;
  }

  insertText(index: number, text: string) {
    let origin: Id | null = this.text.ids(index - 1, index)[0] ?? null;
    if (index < 0 || (index > 0 && !origin)) throw new RangeError("Insert position is outside the text");
    for (const char of text) origin = this.commit({ kind: "insert", origin, char });
  }

  deleteText(index: number, length: number) {
    for (const target of this.text.ids(index, index + length)) this.commit({ kind: "delete", target });
  }

  setCell(row: string, col: string, value: Value) { this.commit({ kind: "set", row, col, value }); }

  removeRow(row: string) { this.commit({ kind: "remove", row, seen: this.table.writesOf(row) }); }

  version(): Version {
    return Object.fromEntries([...this.log].map(([r, ops]) => [r, ops.length]));
  }

  /** Every operation the holder of `version` is missing. */
  since(version: Version): Op[] {
    return [...this.log].flatMap(([r, ops]) => ops.slice(Object.hasOwn(version, r) ? version[r] : 0));
  }

  /** Accepts operations in any order, any number of times. */
  receive(ops: Op[]) {
    for (const op of ops) {
      if (op.seq > this.have(op.id.r)) this.waiting.set(`${op.id.r}#${op.seq}`, op);
    }
    for (let progress = true; progress;) {
      progress = false;
      for (const [key, op] of this.waiting) {
        if (op.seq <= this.have(op.id.r)) { this.waiting.delete(key); continue; }
        if (!this.ready(op)) continue;
        this.waiting.delete(key);
        this.apply(op);
        progress = true;
      }
    }
  }

  get pending() { return this.waiting.size; }
  get size() { let n = 0; for (const ops of this.log.values()) n += ops.length; return n; }

  /** Canonical state. Equal strings mean converged replicas. */
  digest() { return JSON.stringify([this.text.toString(), this.table]); }

  private have(r: string) { return this.log.get(r)?.length ?? 0; }

  private ready(op: Op) {
    if (op.seq !== this.have(op.id.r) + 1) return false;
    if (op.kind === "insert") return !op.origin || this.text.has(op.origin);
    if (op.kind === "delete") return this.text.has(op.target);
    return true;
  }

  private commit(body: Body): Id {
    const id = { c: this.clock + 1, r: this.name };
    this.apply({ ...body, id, seq: this.have(this.name) + 1 } as Op);
    return id;
  }

  private apply(op: Op) {
    this.clock = Math.max(this.clock, op.id.c);
    let ops = this.log.get(op.id.r);
    if (!ops) this.log.set(op.id.r, (ops = []));
    ops.push(op);
    switch (op.kind) {
      case "insert":
        if (this.text.has(op.id)) throw new Error(`Duplicate id ${keyOf(op.id)}`);
        return this.text.insert(op.id, op.origin, op.char);
      case "delete": return this.text.delete(op.target);
      case "set": return this.table.set(op.id, op.seq, op.row, op.col, op.value);
      case "remove": return this.table.remove(op.row, op.seen);
    }
  }
}
