import { describe, expect, it } from 'vitest';
import { findShortages, formatShortages, remainingNeeds } from '@/modules/production/domain/shortage';
import type { StepDef } from '@/modules/production';

const stock = [
  { id: 1, name: 'Ti-6Al-4V powder', unit: 'kg', kind: 'MATERIAL' as const, available: 2 },
  { id: 2, name: 'Argon gas', unit: 'm³', kind: 'MATERIAL' as const, available: 10 },
  { id: 3, name: 'SLM printer', unit: 'h', kind: 'MACHINE' as const, available: 0 },
];

describe('findShortages', () => {
  it('lists each material whose total need is above what is available, by name', () => {
    const s = findShortages([
      { resourceId: 1, quantity: 1.5 }, { resourceId: 1, quantity: 0.6 }, // 2.1 > 2
      { resourceId: 2, quantity: 10 }, // exactly enough
      { resourceId: 3, quantity: 6 }, // machines never run short
    ], stock);
    expect(s).toEqual([{ resourceId: 1, name: 'Ti-6Al-4V powder', unit: 'kg', need: 2.1, available: 2 }]);
  });

  it('treats a negative available as 0 and ignores unknown resources', () => {
    const s = findShortages([{ resourceId: 2, quantity: 1 }, { resourceId: 99, quantity: 5 }],
      [{ ...stock[1], available: -1 }]);
    expect(s).toEqual([{ resourceId: 2, name: 'Argon gas', unit: 'm³', need: 1, available: 0 }]);
  });

  it('formats a shortage list for a message', () => {
    expect(formatShortages([
      { resourceId: 2, name: 'Argon gas', unit: 'm³', need: 4, available: 0 },
      { resourceId: 1, name: 'Ti-6Al-4V powder', unit: 'kg', need: 2.1, available: 2 },
    ])).toBe('Argon gas needs 4 m³, 0 m³ available; Ti-6Al-4V powder needs 2.1 kg, 2 kg available');
  });
});

describe('remainingNeeds', () => {
  const step = (id: number, sequence: number, recipe: [number, number][]): StepDef => ({
    id, stationId: id, code: `S${id}`, name: `Step ${id}`, sequence, capacity: 1, isInspection: false, needsApproval: false,
    recipe: recipe.map(([resourceId, quantityPerUnit]) => ({ resourceId, quantityPerUnit })),
  });
  const route = [step(10, 1, [[1, 1]]), step(11, 2, [[1, 0.5], [2, 2]]), step(12, 3, [[2, 1]])];

  it('counts the current operation while it waits, then everything after it, times the quantity', () => {
    expect(remainingNeeds(route, 11, 'WAITING', 2)).toEqual([
      { resourceId: 1, quantity: 1 }, { resourceId: 2, quantity: 4 }, { resourceId: 2, quantity: 2 },
    ]);
  });

  it('skips the current operation once it is in progress (its material is already reserved)', () => {
    expect(remainingNeeds(route, 11, 'IN_PROGRESS', 2)).toEqual([{ resourceId: 2, quantity: 2 }]);
  });

  it('needs nothing without a current operation', () => {
    expect(remainingNeeds(route, null, null, 2)).toEqual([]);
  });
});
