/** A Lamport timestamp. Ties are broken by replica name, giving a total order. */
export interface Id { c: number; r: string }

export type Value = string | number | boolean | null;

interface Header {
  id: Id;
  /** Position in the author's own log, starting at 1 with no gaps. */
  seq: number;
}
export type Op = Header & (
  | { kind: "insert"; origin: Id | null; char: string }
  | { kind: "delete"; target: Id }
  | { kind: "set"; row: string; col: string; value: Value }
  | { kind: "remove"; row: string; seen: Version }
);

/** Highest contiguous `seq` received from each replica. */
export type Version = Record<string, number>;

export const compareIds = (a: Id, b: Id) => a.c - b.c || (a.r < b.r ? -1 : a.r > b.r ? 1 : 0);
export const keyOf = (id: Id) => `${id.c}@${id.r}`;
