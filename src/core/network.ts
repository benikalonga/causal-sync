import { decode, encode } from "./codec";
import type { Replica } from "./replica";

/** Small seeded generator (mulberry32), so every failure can be replayed. */
export function rng(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
}

export interface Faults { minDelay: number; maxDelay: number; loss: number; duplicate: number; corrupt: number }
export interface Packet { from: string; to: string; bytes: Uint8Array; sent: number; due: number; type: "version" | "ops" }

/**
 * Discrete-event network. Peers gossip by sending their version and getting the
 * missing operations back. No message has to arrive: the next round repairs it.
 */
export class Network {
  now = 0;
  inFlight: Packet[] = [];
  stats = { sent: 0, dropped: 0, rejected: 0, bytes: 0 };
  private cut = new Set<string>();
  private nextGossip = 0;

  constructor(readonly peers: Map<string, Replica>, public faults: Faults, private random: () => number, private interval = 400) {}

  private link(a: string, b: string) { return a < b ? `${a}|${b}` : `${b}|${a}`; }
  isConnected(a: string, b: string) { return !this.cut.has(this.link(a, b)); }
  setConnected(a: string, b: string, on: boolean) {
    if (on) this.cut.delete(this.link(a, b)); else this.cut.add(this.link(a, b));
  }
  heal() { this.cut.clear(); }

  private send(from: string, to: string, message: Parameters<typeof encode>[0]) {
    const copies = this.random() < this.faults.duplicate ? 2 : 1;
    for (let i = 0; i < copies; i++) {
      const bytes = encode(message);
      this.stats.sent++;
      this.stats.bytes += bytes.length;
      if (!this.isConnected(from, to) || this.random() < this.faults.loss) { this.stats.dropped++; continue; }
      if (this.random() < this.faults.corrupt) bytes[Math.floor(this.random() * bytes.length)]! ^= 1 << Math.floor(this.random() * 8);
      const delay = this.faults.minDelay + this.random() * (this.faults.maxDelay - this.faults.minDelay);
      this.inFlight.push({ from, to, bytes, sent: this.now, due: this.now + delay, type: message.type });
    }
  }

  private deliver(p: Packet) {
    if (!this.isConnected(p.from, p.to)) { this.stats.dropped++; return; }
    let message;
    try { message = decode(p.bytes); } catch { this.stats.rejected++; return; }
    const peer = this.peers.get(p.to)!;
    if (message.type === "ops") return peer.receive(message.ops);
    const ops = peer.since(message.version);
    if (ops.length) this.send(p.to, p.from, { type: "ops", ops });
  }

  advance(ms: number) {
    const end = this.now + ms;
    for (;;) {
      const next = this.inFlight.reduce<Packet | null>((a, b) => (!a || b.due < a.due ? b : a), null);
      const at = Math.min(next?.due ?? Infinity, this.nextGossip);
      if (at > end) break;
      this.now = at;
      if (next && next.due === at) {
        this.inFlight.splice(this.inFlight.indexOf(next), 1);
        this.deliver(next);
      } else {
        this.nextGossip = at + this.interval;
        for (const [name, peer] of this.peers) for (const other of this.peers.keys()) {
          if (other !== name) this.send(name, other, { type: "version", version: peer.version() });
        }
      }
    }
    this.now = end;
  }

  get converged() {
    const peers = [...this.peers.values()];
    return peers.every((p) => p.pending === 0 && p.digest() === peers[0]!.digest());
  }
}
