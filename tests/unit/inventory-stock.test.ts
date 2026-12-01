import { describe, expect, it } from 'vitest';
import { checkCanConsume, checkCanReserve, type ResourceView } from '@/modules/inventory';

const powder: ResourceView = {
  id: 1, code: 'TI64', name: 'Ti-6Al-4V powder', kind: 'MATERIAL', unit: 'kg', uomId: 1, description: '', active: true,
  onHand: 5, reserved: 3.9, held: 0, expired: 0, hasExpiry: false, hasLot: false, hasSerial: false, productId: null, available: 1.1, lowStockThreshold: null, isLow: false,
};
const cnc: ResourceView = {
  id: 2, code: 'CNC', name: 'CNC machine', kind: 'MACHINE', unit: 'h', uomId: 2, description: '', active: true,
  onHand: 0, reserved: 0, held: 0, expired: 0, hasExpiry: false, hasLot: false, hasSerial: false, productId: null, available: 0, lowStockThreshold: null, isLow: false,
};
const res = [powder, cnc];

describe('checkCanReserve', () => {
  it('reports shortfall with exact copy', () => {
    const r = checkCanReserve(res, [{ resourceId: 1, quantity: 2.4 }]);
    expect(r).toEqual({
      ok: false,
      error: { code: 'INSUFFICIENT_STOCK', message: 'Ti-6Al-4V powder: need 2.4 kg, available 1.1 kg' },
    });
  });
  it('allows exactly covered quantity', () => {
    expect(checkCanReserve(res, [{ resourceId: 1, quantity: 1.1 }]).ok).toBe(true);
  });
  it('never blocks a machine', () => {
    expect(checkCanReserve(res, [{ resourceId: 2, quantity: 999 }]).ok).toBe(true);
  });
  it('unknown resource is NOT_FOUND', () => {
    const r = checkCanReserve(res, [{ resourceId: 99, quantity: 1 }]);
    expect(!r.ok && r.error.code).toBe('NOT_FOUND');
  });
});

describe('checkCanConsume', () => {
  const own = [{ resourceId: 1, quantity: 1 }];
  it('allows own reservation plus available', () => {
    expect(checkCanConsume(res, own, [{ resourceId: 1, quantity: 2.1 }]).ok).toBe(true);
  });
  it('rejects beyond that', () => {
    const r = checkCanConsume(res, own, [{ resourceId: 1, quantity: 2.2 }]);
    expect(!r.ok && r.error.code).toBe('OVER_AVAILABLE');
  });
  it('rejects negative and NaN', () => {
    for (const q of [-1, NaN]) {
      const r = checkCanConsume(res, [], [{ resourceId: 1, quantity: q }]);
      expect(!r.ok && r.error.code).toBe('INVALID_INPUT');
    }
  });
});
