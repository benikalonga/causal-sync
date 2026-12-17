# Causal Sync

A local-first sync engine written from scratch. Three replicas share a note and a task table, stay editable while disconnected, and always merge to the same state.

## Run it

```bash
npm install
npm test
npm run fuzz   # 2,000 random network histories
npm run dev
```

In the demo, switch off a link, edit two replicas differently, then switch it back on.

## What is inside

| File | Purpose |
| --- | --- |
| `core/text.ts` | Replicated text (RGA) with stable caret anchors |
| `core/table.ts` | Last-writer-wins cells, where a concurrent edit survives a removal |
| `core/replica.ts` | Lamport clock, operation log, out-of-order delivery |
| `core/codec.ts` | Binary format with run compression and a checksum |
| `core/network.ts` | Seeded simulator with delay, loss, duplication, corruption and partitions |

The fuzz test compares the final text with a second, independent implementation of the ordering rule. A failing seed can be replayed exactly. The core has no runtime dependencies.

Fake values are marked with `//demo value`. See [docs/ROADMAP.md](docs/ROADMAP.md) for limits and planned work.
