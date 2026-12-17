import { compareIds, keyOf, type Id } from "./types";

interface Node { id: Id; char: string; deleted: boolean; next: Node | null }

/**
 * Replicated Growable Array.
 *
 * Each character remembers the character it was typed after. Siblings sort by
 * descending id. A child always has a larger id than its parent, so skipping
 * every larger id also skips whole subtrees, which makes the order a preorder
 * walk of the same tree on every replica.
 */
export class TextCrdt {
  private head: Node = { id: { c: 0, r: "" }, char: "", deleted: true, next: null };
  private nodes = new Map<string, Node>();

  has(id: Id) { return this.nodes.has(keyOf(id)); }

  insert(id: Id, origin: Id | null, char: string) {
    let at = origin ? this.nodes.get(keyOf(origin))! : this.head;
    while (at.next && compareIds(at.next.id, id) > 0) at = at.next;
    const node = { id, char, deleted: false, next: at.next };
    at.next = node;
    this.nodes.set(keyOf(id), node);
  }

  delete(id: Id) { this.nodes.get(keyOf(id))!.deleted = true; }

  private *visible() {
    for (let n = this.head.next; n; n = n.next) if (!n.deleted) yield n;
  }

  /** Ids of the visible characters in [from, to). */
  ids(from: number, to: number): Id[] {
    const out: Id[] = [];
    let i = 0;
    for (const n of this.visible()) {
      if (i >= to) break;
      if (i++ >= from) out.push(n.id);
    }
    return out;
  }

  /** Caret position just after `id`, even if that character was deleted. */
  indexAfter(id: Id | null): number {
    if (!id) return 0;
    let i = 0;
    for (let n = this.head.next; n; n = n.next) {
      if (!n.deleted) i++;
      if (compareIds(n.id, id) === 0) return i;
    }
    return i;
  }

  toString() { let s = ""; for (const n of this.visible()) s += n.char; return s; }
  get tombstones() { let n = 0; for (const x of this.nodes.values()) if (x.deleted) n++; return n; }
}
