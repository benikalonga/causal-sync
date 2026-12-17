import { describe, expect, it } from "vitest";
import { decode, encode } from "../src/core/codec";
import { Replica } from "../src/core/replica";
import type { Op } from "../src/core/types";

const sync = (...rs: Replica[]) => { for (const a of rs) for (const b of rs) b.receive(a.since(b.version())); for (const a of rs) for (const b of rs) b.receive(a.since(b.version())); };
const pair = () => [new Replica("A"), new Replica("B")] as const;

describe("text", () => {
  it("merges concurrent edits without interleaving typed words", () => {
    const [a, b] = pair();
    a.insertText(0, "Hello!"); sync(a, b);
    a.insertText(5, " brave"); b.insertText(5, " world");
    b.deleteText(0, 1); b.insertText(0, "J");
    sync(a, b);
    expect(a.text.toString()).toBe(b.text.toString());
    expect(["Jello brave world!", "Jello world brave!"]).toContain(a.text.toString());
  });
  it("keeps emoji whole and caret anchors stable", () => {
    const [a, b] = pair();
    a.insertText(0, "a🚀b"); sync(a, b);
    const anchor = b.text.ids(1, 2)[0]!;
    a.insertText(0, "zz"); a.deleteText(3, 1); sync(a, b);
    expect(b.text.toString()).toBe("zzab");
    expect(b.text.indexAfter(anchor)).toBe(3);
  });
  it("rejects positions outside the text", () => {
    const [a] = pair();
    expect(() => a.insertText(3, "x")).toThrow(RangeError);
    expect(() => a.insertText(-1, "x")).toThrow(RangeError);
  });
});

describe("table", () => {
  it("merges different cells and picks one winner for the same cell", () => {
    const [a, b] = pair();
    a.setCell("r", "x", 1); sync(a, b);
    a.setCell("r", "x", 2); b.setCell("r", "x", 3); b.setCell("r", "y", true);
    sync(a, b);
    expect(a.table.toJSON()).toEqual({ r: { x: 3, y: true } });
    expect(b.table.toJSON()).toEqual(a.table.toJSON());
  });
  it("lets a concurrent edit survive a removal, but removes otherwise", () => {
    const [a, b] = pair();
    a.setCell("keep", "x", 1); a.setCell("drop", "x", 1); sync(a, b);
    a.removeRow("keep"); a.removeRow("drop"); b.setCell("keep", "x", 2);
    sync(a, b);
    expect(a.table.toJSON()).toEqual({ keep: { x: 2 } });
    expect(b.digest()).toBe(a.digest());
  });
});

describe("delivery", () => {
  it("accepts reversed and repeated operations", () => {
    const [a, b] = pair();
    a.insertText(0, "order"); a.deleteText(1, 2); a.setCell("r", "c", null);
    const ops = a.since({});
    for (const op of [...ops].reverse()) { b.receive([op]); b.receive([op]); }
    expect(b.pending).toBe(0);
    expect(b.digest()).toBe(a.digest());
  });
  it("holds back operations whose dependencies are missing", () => {
    const [a, b] = pair();
    a.insertText(0, "ab");
    b.receive([a.since({})[1]!]);
    expect([b.pending, b.text.toString()]).toEqual([1, ""]);
  });
  it("continues its own history after a restore", () => {
    const [a, b] = pair();
    a.insertText(0, "one"); sync(a, b);
    const again = Replica.restore("A", a.since({}));
    again.insertText(3, " two"); sync(again, b);
    expect(b.text.toString()).toBe("one two");
    expect(() => Replica.restore("A", a.since({ A: 1 }))).toThrow("gaps");
  });
});

describe("wire format", () => {
  const sample = () => {
    const [a, b] = pair();
    a.insertText(0, "run of text ✓🚀"); a.setCell("row", "col", -1.5); sync(a, b);
    b.insertText(3, "!"); b.deleteText(0, 2); b.removeRow("row"); b.setCell("__proto__", "c", "x");
    sync(a, b);
    return a.since({});
  };
  it("round-trips every operation", () => {
    const ops = sample();
    expect(decode(encode({ type: "ops", ops }))).toEqual({ type: "ops", ops });
    expect(decode(encode({ type: "version", version: { A: 300, B: 2 ** 40 } }))).toEqual({ type: "version", version: { A: 300, B: 2 ** 40 } });
  });
  it("stores long runs in about one byte per character", () => {
    const [a] = pair();
    a.insertText(0, "x".repeat(5000));
    expect(encode({ type: "ops", ops: a.since({}) }).length).toBeLessThan(5030);
  });
  it("detects every single-bit error and every truncation", () => {
    const bytes = encode({ type: "ops", ops: sample() as Op[] });
    for (let i = 0; i < bytes.length * 8; i++) {
      const bad = bytes.slice(); bad[i >> 3]! ^= 1 << (i & 7);
      expect(() => decode(bad)).toThrow();
    }
    for (let n = 0; n < bytes.length; n++) expect(() => decode(bytes.subarray(0, n))).toThrow();
  });
});
