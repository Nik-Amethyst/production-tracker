import { countMachinesAt, type Station } from '@/modules/catalog';
import { qualifiedLabour } from '@/modules/workforce';
import type { Db, Tx } from '@/shared/db/client';

/**
 * How many orders may be in progress at a station right now (ADR-34); null means no limit.
 * Number of machines counts the station's active machines; number of labour counts the active
 * people whose role may work there (busy or not: being busy is what the limit is about).
 */
export function capacityOf(db: Db | Tx, s: Pick<Station, 'id' | 'capacityMode' | 'capacity'>): number | null {
  switch (s.capacityMode) {
    case 'MACHINES': return countMachinesAt(db, s.id);
    case 'LABOUR': return qualifiedLabour(db, s.id).length;
    case 'UNLIMITED': return null;
    default: return s.capacity;
  }
}

/** Is a station with `inProgress` orders full? Never, without a limit. */
export const isFull = (inProgress: number, capacity: number | null) => capacity !== null && inProgress >= capacity;
