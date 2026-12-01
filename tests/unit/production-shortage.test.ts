import { describe, expect, it } from 'vitest';
import { findShortages, formatShortages, remainingNeeds, stepsText } from '@/modules/production/domain/shortage';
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
    expect(s).toEqual([{ resourceId: 1, name: 'Ti-6Al-4V powder', unit: 'kg', need: 2.1, available: 2, steps: [] }]);
  });

  it('treats a negative available as 0 and ignores unknown resources', () => {
    const s = findShortages([{ resourceId: 2, quantity: 1 }, { resourceId: 99, quantity: 5 }],
      [{ ...stock[1], available: -1 }]);
    expect(s).toEqual([{ resourceId: 2, name: 'Argon gas', unit: 'm³', need: 1, available: 0, steps: [] }]);
  });

  it('names the steps that use a short material, once each, in route order', () => {
    const s = findShortages([
      { resourceId: 1, quantity: 1, step: 'Printing' }, { resourceId: 2, quantity: 1, step: 'Printing' },
      { resourceId: 1, quantity: 1, step: 'Packing' }, { resourceId: 1, quantity: 1, step: 'Printing' },
    ], stock);
    expect(s).toEqual([{ resourceId: 1, name: 'Ti-6Al-4V powder', unit: 'kg', need: 3, available: 2, steps: ['Printing', 'Packing'] }]);
  });

  it('formats a shortage list for a message, with the steps when known', () => {
    expect(formatShortages([
      { resourceId: 2, name: 'Argon gas', unit: 'm³', need: 4, available: 0, steps: ['3D Printing (SLM)'] },
      { resourceId: 1, name: 'Ti-6Al-4V powder', unit: 'kg', need: 2.1, available: 2, steps: [] },
    ])).toBe('Argon gas needs 4 m³ at 3D Printing (SLM), 0 m³ available; Ti-6Al-4V powder needs 2.1 kg, 2 kg available');
  });

  it('joins step names into a phrase', () => {
    expect([[], ['A'], ['A', 'B'], ['A', 'B', 'C']].map(stepsText)).toEqual(['', 'A', 'A and B', 'A, B and C']);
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
      { resourceId: 1, quantity: 1, step: 'Step 11' }, { resourceId: 2, quantity: 4, step: 'Step 11' }, { resourceId: 2, quantity: 2, step: 'Step 12' },
    ]);
  });

  it('skips the current operation once it is in progress (its material is already reserved)', () => {
    expect(remainingNeeds(route, 11, 'IN_PROGRESS', 2)).toEqual([{ resourceId: 2, quantity: 2, step: 'Step 12' }]);
  });

  it('needs nothing without a current operation', () => {
    expect(remainingNeeds(route, null, null, 2)).toEqual([]);
  });
});
