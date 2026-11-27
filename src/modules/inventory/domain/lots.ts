import { roundQty } from '@/shared/qty';

/**
 * The ledger fields lot tracking needs. On a receipt, null and '' both mean "no lot". On consumption,
 * '' means it came from stock received without a lot, and null means it was booked before lots were
 * tracked (ADR-26).
 */
export type LotMove = { id: number; type: string; quantity: number; lot: string | null; at: string };

/** What is left of one lot of one material. `lot` '' = stock received without a lot. */
export type LotBalance = { lot: string; quantity: number; received: number; firstAt: string };

/** One slice of a consumption: how much came out of which lot. */
export type LotPick = { lot: string; quantity: number };

/**
 * Take `quantity` from the lots oldest first (FIFO, ADR-26). Whatever the lots cannot cover goes on
 * '' so the ledger still balances; with stock checked before consuming, that does not happen.
 */
export function allocateFifo(balances: LotBalance[], quantity: number): LotPick[] {
  const picks = new Map<string, number>();
  let left = roundQty(quantity);
  for (const b of balances) {
    if (left <= 0) break;
    if (b.quantity <= 0) continue;
    const take = Math.min(b.quantity, left);
    picks.set(b.lot, roundQty((picks.get(b.lot) ?? 0) + take));
    left = roundQty(left - take);
  }
  if (left > 0) picks.set('', roundQty((picks.get('') ?? 0) + left));
  return [...picks].map(([lot, q]) => ({ lot, quantity: q }));
}

/**
 * Replay one material's ledger into what is left of each lot, oldest lot first. Receipts add to
 * their lot and consumption takes from its lot. Consumption booked before lots were tracked has no
 * lot: it is spread oldest first, as it would be today. Reserve and release change nothing on hand.
 */
export function lotBalances(moves: LotMove[]): LotBalance[] {
  const lots = new Map<string, LotBalance>();
  const ordered = [...moves].sort((a, b) => a.at.localeCompare(b.at) || a.id - b.id);
  const oldestFirst = () => [...lots.values()].sort((a, b) => a.firstAt.localeCompare(b.firstAt) || a.lot.localeCompare(b.lot));
  for (const m of ordered) {
    const lot = m.lot ?? '';
    if (m.type === 'RESTOCK' || (m.type === 'ADJUST' && m.quantity > 0)) {
      const b = lots.get(lot) ?? { lot, quantity: 0, received: 0, firstAt: m.at };
      b.quantity = roundQty(b.quantity + m.quantity);
      b.received = roundQty(b.received + m.quantity);
      lots.set(lot, b);
    } else if (m.type === 'CONSUME' || m.type === 'ADJUST') {
      const q = Math.abs(m.quantity);
      const picks = m.lot === null ? allocateFifo(oldestFirst(), q) : [{ lot, quantity: q }];
      for (const p of picks) {
        const b = lots.get(p.lot) ?? { lot: p.lot, quantity: 0, received: 0, firstAt: m.at };
        b.quantity = roundQty(b.quantity - p.quantity);
        lots.set(p.lot, b);
      }
    }
  }
  return oldestFirst();
}
