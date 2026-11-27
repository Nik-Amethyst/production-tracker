import { describe, expect, it } from 'vitest';
import { allocateFifo, lotBalances, type LotMove } from '@/modules/inventory/domain/lots';

const at = (d: number) => `2026-11-${String(d).padStart(2, '0')}T08:00:00.000Z`;
const restock = (lot: string | null, quantity: number, d: number, id: number): LotMove =>
  ({ id, type: 'RESTOCK', quantity, lot, at: at(d) });
const consume = (lot: string | null, quantity: number, d: number, id: number): LotMove =>
  ({ id, type: 'CONSUME', quantity, lot, at: at(d) });

describe('lotBalances', () => {
  it('adds receipts per lot and takes away consumption of that lot, oldest lot first', () => {
    const b = lotBalances([
      restock('B', 5, 10, 2), restock('A', 3, 1, 1), consume('A', 1, 11, 3), restock('B', 1, 12, 4),
    ]);
    expect(b).toEqual([
      { lot: 'A', quantity: 2, received: 3, firstAt: at(1) },
      { lot: 'B', quantity: 6, received: 6, firstAt: at(10) },
    ]);
  });

  it('treats a receipt without a lot as its own "" lot', () => {
    expect(lotBalances([restock(null, 2, 1, 1), restock('', 1, 2, 2)]))
      .toEqual([{ lot: '', quantity: 3, received: 3, firstAt: at(1) }]);
  });

  it('spreads older consumption that has no lot over the lots oldest first', () => {
    const b = lotBalances([restock('A', 3, 1, 1), restock('B', 5, 2, 2), consume(null, 4, 3, 3)]);
    expect(b.map((x) => [x.lot, x.quantity])).toEqual([['A', 0], ['B', 4]]);
  });

  it('replays by time, then by id, whatever order the rows come in', () => {
    const b = lotBalances([consume(null, 2, 5, 9), restock('B', 2, 3, 2), restock('A', 2, 1, 7)]);
    expect(b.map((x) => [x.lot, x.quantity])).toEqual([['A', 0], ['B', 2]]);
  });

  it('ignores reserve and release rows, which do not change what is on hand', () => {
    const b = lotBalances([
      restock('A', 3, 1, 1), { id: 2, type: 'RESERVE', quantity: 3, lot: null, at: at(2) },
      { id: 3, type: 'RELEASE', quantity: 3, lot: null, at: at(3) },
    ]);
    expect(b[0].quantity).toBe(3);
  });
});

describe('allocateFifo', () => {
  const balances = [
    { lot: 'A', quantity: 0.4, received: 1, firstAt: at(1) },
    { lot: 'B', quantity: 5, received: 5, firstAt: at(2) },
  ];

  it('takes from the oldest lot first and moves on when it runs out', () => {
    expect(allocateFifo(balances, 1)).toEqual([{ lot: 'A', quantity: 0.4 }, { lot: 'B', quantity: 0.6 }]);
  });

  it('stays in one lot when it covers the quantity', () => {
    expect(allocateFifo(balances, 0.4)).toEqual([{ lot: 'A', quantity: 0.4 }]);
  });

  it('skips empty lots', () => {
    expect(allocateFifo([{ ...balances[0], quantity: 0 }, balances[1]], 2)).toEqual([{ lot: 'B', quantity: 2 }]);
  });

  it('puts anything the lots cannot cover on "" so the ledger still balances', () => {
    expect(allocateFifo(balances, 6)).toEqual([
      { lot: 'A', quantity: 0.4 }, { lot: 'B', quantity: 5 }, { lot: '', quantity: 0.6 },
    ]);
  });

  it('returns nothing for zero', () => {
    expect(allocateFifo(balances, 0)).toEqual([]);
  });
});

describe('takeInOrder (shared with the Complete dialog preview)', () => {
  it('reports what the buckets could not cover', async () => {
    const { takeInOrder } = await import('@/shared/fifo');
    const r = takeInOrder([{ quantity: 1 }, { quantity: 0 }, { quantity: 0.5 }], 2);
    expect(r.picks.map((p) => p.quantity)).toEqual([1, 0.5]);
    expect(r.short).toBe(0.5);
    expect(takeInOrder([{ quantity: 3 }], 0)).toEqual({ picks: [], short: 0 });
  });
});
