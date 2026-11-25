import { describe as suite, expect, it } from 'vitest';
import { asLines, consumptionVisits, describe, safeDecode } from '../../src/app/orders/[code]/order-history';
import type { OrderEvent } from '@/modules/traceability';

const ev = (o: Partial<OrderEvent> & { type: string }): OrderEvent => ({
  id: 1, orderId: 1, orderCode: 'ORD-1', stepId: 1, stepName: 'CNC Finishing', payload: {}, actor: null,
  at: '2026-11-01T00:00:00Z', ...o,
}) as OrderEvent;

const good = { resourceId: 1, resourceName: 'Powder', unit: 'kg', planned: 1, actual: 2 };

suite('asLines', () => {
  it('keeps valid lines and drops malformed ones', () => {
    const bad = [null, 5, {}, { ...good, planned: undefined }, { ...good, actual: NaN }, { ...good, unit: 3 }, { ...good, resourceId: 'x' }];
    expect(asLines({ lines: [good, ...bad] })).toEqual([good]);
  });
  it('handles missing or non-object payloads', () => {
    expect(asLines(null)).toEqual([]);
    expect(asLines({ lines: 'x' })).toEqual([]);
    expect(asLines(undefined)).toEqual([]);
  });
});

suite('consumptionVisits', () => {
  it('numbers visits per step and survives bad payloads', () => {
    const v = consumptionVisits([
      ev({ type: 'COMPLETED_STEP', payload: { lines: [good, null] } }),
      ev({ type: 'INSPECTION_FAILED', payload: null as never }),
      ev({ type: 'COMPLETED_STEP', payload: { lines: [good] } }),
      ev({ type: 'STARTED' }),
    ]);
    expect(v.map((x) => [x.visit, x.lines.length])).toEqual([[1, 1], [2, 0], [3, 1]]);
  });
});

suite('describe', () => {
  it('falls back to a readable form for unknown types', () => {
    expect(describe(ev({ type: 'PART_SCRAPPED' as never }), undefined).text).toBe('Part scrapped');
  });
  it('tolerates null and non-object payloads', () => {
    expect(describe(ev({ type: 'CANCELLED', payload: null as never }), undefined).text).toBe('Cancelled');
    expect(describe(ev({ type: 'INSPECTION_FAILED', payload: 'x' as never }), undefined).text).toBe('Failed inspection');
    expect(describe(ev({ type: 'REWORK_SENT', payload: null as never }), undefined).text).toBe('Sent back to an earlier step');
  });
  it('merges a failed inspection with the rework that follows', () => {
    const d = describe(
      ev({ type: 'INSPECTION_FAILED', payload: { reason: 'Porosity' } }),
      ev({ type: 'REWORK_SENT', payload: { toStepName: '3D Printing (SLM)' } }),
    );
    expect(d).toEqual({ text: 'Failed inspection — Porosity → sent back to 3D Printing (SLM)', merged: true });
  });
  it('does not merge when the following rework payload is null', () => {
    const d = describe(ev({ type: 'INSPECTION_FAILED', payload: { reason: 'x' } }), ev({ type: 'REWORK_SENT', payload: null as never }));
    expect(d.merged).toBe(false);
  });
});

suite('safeDecode', () => {
  it('returns null for malformed escapes', () => {
    expect(safeDecode('%')).toBeNull();
    expect(safeDecode('ORD%2D1')).toBe('ORD-1');
  });
});
