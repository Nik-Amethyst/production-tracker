import type { Tx } from '@/shared/db/client';
import { orderEvents } from './schema';
import type { NewEvent } from './types';

/** Append events inside the caller's transaction. Append-only: no update/delete exists. */
export function record(tx: Tx, events: NewEvent[]): void {
  if (events.length === 0) return;
  tx.insert(orderEvents).values(events.map((e) => ({ ...e, payload: e.payload ?? {} }))).run();
}
