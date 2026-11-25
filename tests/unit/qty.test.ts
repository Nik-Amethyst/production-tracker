import { describe, expect, it } from 'vitest';
import { roundQty } from '@/shared/qty';

describe('roundQty', () => {
  it('rounds to 3 decimals', () => {
    expect(roundQty(0.1 + 0.2)).toBe(0.3);
    expect(roundQty(2.0004)).toBe(2);
    expect(roundQty(-1.23456)).toBe(-1.235);
  });
});
