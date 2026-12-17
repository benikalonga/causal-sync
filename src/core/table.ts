import { compareIds, type Id, type Value, type Version } from "./types";

interface Row {
  cells: Map<string, { id: Id; value: Value }>;
  /** Latest write per replica, used to decide whether a removal saw everything. */
  writes: Version;
  removed: Version;
}

/**
 * Rows of last-writer-wins cells. Removal only covers writes its author had
 * seen, so a concurrent edit keeps the row alive instead of vanishing silently.
 */
export class TableCrdt {
  private rows = new Map<string, Row>();

  private row(key: string): Row {
    let row = this.rows.get(key);
    if (!row) this.rows.set(key, (row = { cells: new Map(), writes: {}, removed: {} }));
    return row;
  }

  set(id: Id, seq: number, key: string, col: string, value: Value) {
    const row = this.row(key), cell = row.cells.get(col);
    if (!cell || compareIds(id, cell.id) > 0) row.cells.set(col, { id, value });
    row.writes[id.r] = Math.max(row.writes[id.r] ?? 0, seq);
  }

  remove(key: string, seen: Version) {
    const { removed } = this.row(key);
    for (const [r, n] of Object.entries(seen)) removed[r] = Math.max(removed[r] ?? 0, n);
  }

  writesOf(key: string): Version { return { ...this.rows.get(key)?.writes }; }

  toJSON(): Record<string, Record<string, Value>> {
    const out: Record<string, Record<string, Value>> = {};
    for (const key of [...this.rows.keys()].sort()) {
      const { cells, writes, removed } = this.rows.get(key)!;
      if (!Object.entries(writes).some(([r, n]) => n > (removed[r] ?? 0))) continue;
      out[key] = Object.fromEntries([...cells].sort(([a], [b]) => (a < b ? -1 : 1)).map(([c, v]) => [c, v.value]));
    }
    return out;
  }
}
