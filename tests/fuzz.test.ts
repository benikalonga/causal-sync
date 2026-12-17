import { expect, it } from "vitest";
import { Network, rng } from "../src/core/network";
import { Replica } from "../src/core/replica";
import { compareIds, keyOf, type Op } from "../src/core/types";

/** Independent model: build the insertion tree and walk it, with no linked list. */
function referenceText(ops: Op[]) {
  const children = new Map<string, Op[]>(), gone = new Set<string>();
  for (const op of ops) {
    if (op.kind === "delete") gone.add(keyOf(op.target));
    if (op.kind !== "insert") continue;
    const parent = op.origin ? keyOf(op.origin) : "root";
    children.set(parent, [...(children.get(parent) ?? []), op]);
  }
  let out = "";
  const stack = ["root"], chars = new Map(ops.flatMap((o) => (o.kind === "insert" ? [[keyOf(o.id), o.char]] : [])));
  while (stack.length) {
    const key = stack.pop()!;
    if (!gone.has(key)) out += chars.get(key) ?? "";
    stack.push(...(children.get(key) ?? []).sort((a, b) => compareIds(a.id, b.id)).map((o) => keyOf(o.id)));
  }
  return out;
}

function run(seed: number) {
  const random = rng(seed), pick = (n: number) => Math.floor(random() * n);
  const names = ["A", "B", "C", "D"];
  const peers = new Map(names.map((n) => [n, new Replica(n)]));
  const net = new Network(peers, { minDelay: 5, maxDelay: 900, loss: 0.3, duplicate: 0.2, corrupt: 0.1 }, random);
  for (let i = 0; i < 80; i++) {
    const p = peers.get(names[pick(4)]!)!, length = [...p.text.toString()].length;
    const action = pick(10);
    if (action < 4) p.insertText(pick(length + 1), [..."a🚀c"].slice(0, 1 + pick(3)).join(""));
    else if (action < 6) p.deleteText(pick(length + 1), 1 + pick(4));
    else if (action < 8) p.setCell(`r${pick(4)}`, `c${pick(2)}`, pick(100));
    else if (action < 9) p.removeRow(`r${pick(4)}`);
    else net.setConnected(names[pick(4)]!, names[pick(4)]!, random() < 0.5);
    if (random() < 0.1) peers.set(p.name, Replica.restore(p.name, p.since({})));
    net.advance(pick(300));
  }
  net.heal();
  net.faults = { minDelay: 1, maxDelay: 50, loss: 0, duplicate: 0, corrupt: 0 };
  net.advance(5000);
  return { net, peers };
}

it("converges after loss, duplication, corruption, restarts and partitions", () => {
  for (let seed = 1; seed <= Number(process.env["FUZZ_SEEDS"] ?? 200); seed++) {
    const { net, peers } = run(seed);
    expect(net.converged, `seed ${seed}`).toBe(true);
    const a = peers.get("A")!;
    expect(a.text.toString(), `seed ${seed}`).toBe(referenceText(a.since({})));
  }
}, 120_000);

it("replays the same seed to the same result", () => {
  const [x, y] = [run(42), run(42)];
  expect(x.net.stats).toEqual(y.net.stats);
  expect(x.peers.get("A")!.digest()).toBe(y.peers.get("A")!.digest());
});
