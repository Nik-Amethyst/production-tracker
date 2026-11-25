import { describe, expect, it } from 'vitest';
import { createTestDb } from '../helpers/db';
import { runCommand } from '@/shared/db/command';
import { eventsOfType, record, recentActivity, timeline, type NewEvent } from '@/modules/traceability';

const ev = (over: Partial<NewEvent> = {}): NewEvent => ({
  orderId: 1, orderCode: 'MO-1', type: 'CREATED', stepId: null, stepName: null,
  actor: 'ann', at: '2026-01-01T00:00:00.000Z', ...over,
});

function seed() {
  const db = createTestDb();
  runCommand(db, (tx) => {
    record(tx, [
      ev({ at: '2026-01-03T00:00:00.000Z' }),
      ev({ type: 'COMPLETED_STEP', stepId: 5, stepName: 'Cut', payload: { lines: [{ resourceId: 1, planned: 2, actual: 3 }] } }),
      ev({ orderId: 2, orderCode: 'MO-2' }),
      ev({ type: 'FINISHED' }),
    ]);
    return { ok: true, value: undefined };
  });
  return db;
}

describe('traceability', () => {
  it('timeline is oldest-first by id, parses payload, excludes other orders', () => {
    const t = timeline(seed(), 1);
    expect(t.map((e) => e.type)).toEqual(['CREATED', 'COMPLETED_STEP', 'FINISHED']);
    expect(t[0]!.payload).toEqual({});
    expect(t[1]!.payload).toEqual({ lines: [{ resourceId: 1, planned: 2, actual: 3 }] });
    expect(t[1]!.stepName).toBe('Cut');
  });
  it('recentActivity returns newest by id', () => {
    const r = recentActivity(seed(), 2);
    expect(r.map((e) => e.type)).toEqual(['FINISHED', 'CREATED']);
    expect(r[1]!.orderId).toBe(2);
  });
  it('eventsOfType filters, oldest first; empty record is a no-op', () => {
    const db = seed();
    runCommand(db, (tx) => { record(tx, []); return { ok: true, value: undefined }; });
    expect(eventsOfType(db, 1, 'COMPLETED_STEP')).toHaveLength(1);
    expect(eventsOfType(db, 2, 'FINISHED')).toEqual([]);
  });
});
