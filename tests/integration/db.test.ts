import { describe, expect, it } from 'vitest';
import { createTestDb } from '../helpers/db';
import { runCommand } from '@/shared/db/command';
import { err, ok } from '@/shared/result';
import { stations as steps } from '@/shared/db/schema';

const row = {
  code: 'S1', name: 'Step', sortOrder: 1, capacity: 1, isInspection: false, description: 'd',
};

describe('db', () => {
  it('createTestDb returns empty steps', () => {
    expect(createTestDb().select().from(steps).all()).toEqual([]);
  });
  it('runCommand rolls back on err', () => {
    const db = createTestDb();
    const r = runCommand(db, (tx) => {
      tx.insert(steps).values(row).run();
      return err('INVALID_INPUT', 'nope');
    });
    expect(r.ok).toBe(false);
    expect(db.select().from(steps).all()).toHaveLength(0);
  });
  it('runCommand commits on ok', () => {
    const db = createTestDb();
    const r = runCommand(db, (tx) => {
      tx.insert(steps).values(row).run();
      return ok(1);
    });
    expect(r).toEqual({ ok: true, value: 1 });
    expect(db.select().from(steps).all()).toHaveLength(1);
  });
  it('runCommand propagates unexpected errors and rolls back', () => {
    const db = createTestDb();
    expect(() =>
      runCommand(db, (tx) => {
        tx.insert(steps).values(row).run();
        throw new Error('boom');
      }),
    ).toThrow('boom');
    expect(db.select().from(steps).all()).toHaveLength(0);
  });
});
