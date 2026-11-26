import { describe, expect, it } from 'vitest';
import { resolveFactor, type Conversion } from '@/modules/inventory/convert';

// ids: kg=1 g=2 cyl=3 m3=4 box=5 kit=6
const rows: Conversion[] = [
  { id: 1, fromUomId: 1, toUomId: 2, factor: 1000, resourceId: null },
  { id: 2, fromUomId: 3, toUomId: 4, factor: 10, resourceId: 7 },
  { id: 3, fromUomId: 3, toUomId: 4, factor: 5, resourceId: null },
];

describe('resolveFactor', () => {
  it('is 1 for the same unit, even with no rows', () => {
    expect(resolveFactor([], 1, 1, 7)).toBe(1);
  });
  it('uses a conversion forwards and its reciprocal backwards', () => {
    expect(resolveFactor(rows, 1, 2, 9)).toBe(1000);
    expect(resolveFactor(rows, 2, 1, 9)).toBe(1 / 1000);
  });
  it('prefers the material-specific conversion over a global one', () => {
    expect(resolveFactor(rows, 3, 4, 7)).toBe(10);
    expect(resolveFactor(rows, 3, 4, 8)).toBe(5);
  });
  it('ignores other materials conversions', () => {
    expect(resolveFactor(rows.slice(0, 2), 3, 4, 8)).toBeNull();
  });
  it('takes one hop only', () => {
    expect(resolveFactor(rows, 2, 4, 7)).toBeNull();
  });
});
