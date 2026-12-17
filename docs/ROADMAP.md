# Roadmap

## Known limits

- The network is simulated in one page. There is no real transport yet.
- Finding a text position is linear in document length, and deleted characters are never collected.
- Removing a row and later editing it again brings back its old cells.
- A replica must save its log before sending. Losing sent operations would reuse sequence numbers.
- The checksum catches accidents, not attacks. Peers are trusted.

## Planned sessions

1. **Fast sequence.** Replace the linked list with a run-length B-tree. Done when a 250,000-edit trace replays in under one second and matches the current version on every fuzz seed.
2. **Durable storage and transport.** Add an IndexedDB write-ahead log and a WebSocket relay. Done when randomly killing tabs loses no acknowledged edit.
3. **Safe garbage collection.** Drop deleted characters once every known peer has seen them, including peers that return late.
4. **Rich text and undo.** Add formatting marks with clear merge rules, and undo that only reverts local work.
5. **End-to-end encryption.** Sign and encrypt operations, with key rotation when a member leaves. Done when the relay stores only ciphertext and forged operations are refused.
