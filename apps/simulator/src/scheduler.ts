import type { World } from "./world.js";

interface Item {
  ms: number;
  seq: number;
  fn: () => Promise<void> | void;
}

const before = (a: Item, b: Item): boolean => a.ms < b.ms || (a.ms === b.ms && a.seq < b.seq);

/**
 * Motor de eventos discretos: ejecuta callbacks ordenados por tiempo virtual (y orden de
 * alta ante empates) moviendo el reloj del mundo. No usa `setTimeout`.
 */
export class Scheduler {
  private readonly heap: Item[] = [];
  private seq = 0;

  private item(i: number): Item {
    const x = this.heap[i];
    if (!x) throw new Error("índice de montículo inválido");
    return x;
  }

  private swap(i: number, j: number): void {
    const a = this.item(i);
    this.heap[i] = this.item(j);
    this.heap[j] = a;
  }

  at(ms: number, fn: () => Promise<void> | void): void {
    this.heap.push({ ms, seq: this.seq++, fn });
    let i = this.heap.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (!before(this.item(i), this.item(p))) break;
      this.swap(i, p);
      i = p;
    }
  }

  private pop(): Item | undefined {
    const top = this.heap[0];
    const last = this.heap.pop();
    if (top && last && this.heap.length > 0) {
      this.heap[0] = last;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1;
        let m = i;
        if (l < this.heap.length && before(this.item(l), this.item(m))) m = l;
        if (l + 1 < this.heap.length && before(this.item(l + 1), this.item(m))) m = l + 1;
        if (m === i) break;
        this.swap(i, m);
        i = m;
      }
    }
    return top;
  }

  /** Ejecuta todo en orden; el reloj del mundo nunca retrocede. */
  async run(world: World): Promise<void> {
    for (let item = this.pop(); item; item = this.pop()) {
      world.setNow(Math.max(world.nowMs(), item.ms));
      await item.fn();
    }
  }
}
