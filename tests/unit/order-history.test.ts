import { describe as suite, expect, it } from 'vitest';
import { activityRows, asLines, consumptionVisits, describe, historyRows, safeDecode } from '@/lib/order-history';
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

suite('consumptionVisits with a repeated station', () => {
  it('keeps two operations at the same station apart by operationId', () => {
    const v = consumptionVisits([
      ev({ type: 'COMPLETED_STEP', stepId: 7, payload: { operationId: 101, lines: [good] } }),
      ev({ type: 'COMPLETED_STEP', stepId: 7, payload: { operationId: 102, lines: [good] } }),
      ev({ type: 'INSPECTION_FAILED', stepId: 7, payload: { operationId: 102, lines: [] } }),
    ]);
    expect(v.map((x) => [x.key, x.visit])).toEqual([['op:101', 1], ['op:102', 1], ['op:102', 2]]);
  });
  it('falls back to the station id for events without an operationId', () => {
    const v = consumptionVisits([
      ev({ type: 'COMPLETED_STEP', stepId: 7, payload: { lines: [] } }),
      ev({ type: 'COMPLETED_STEP', stepId: 7, payload: { lines: [] } }),
    ]);
    expect(v.map((x) => [x.key, x.visit])).toEqual([['step:7', 1], ['step:7', 2]]);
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
  it('mentions a released reservation only when something was released', () => {
    expect(describe(ev({ type: 'CANCELLED', payload: { reason: 'x', releasedReservation: [] } }), undefined).text)
      .toBe('Cancelled — x');
    expect(describe(ev({ type: 'CANCELLED', payload: { releasedReservation: [{ resourceId: 1, quantity: 2 }] } }), undefined).text)
      .toBe('Cancelled (reservation released)');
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

suite('activityRows', () => {
  // recentActivity order: newest first.
  const failed = ev({ id: 3, orderId: 1, type: 'INSPECTION_FAILED', stepName: 'Final QC', payload: { reason: 'Burr' }, actor: 'Ann' });
  const rework = ev({ id: 4, orderId: 1, type: 'REWORK_SENT', payload: { toStepName: 'CNC Finishing' } });
  const other = ev({ id: 5, orderId: 2, orderCode: 'ORD-2', type: 'STARTED', stepName: 'Packaging', actor: '  ' });

  it('uses timeline wording and merges a failed inspection with its rework', () => {
    const rows = activityRows([other, rework, failed], 10);
    expect(rows.map((r) => r.text)).toEqual([
      'Started Packaging',
      'Failed inspection — Burr → sent back to CNC Finishing',
    ]);
    expect(rows[1]).toMatchObject({ id: 3, orderCode: 'ORD-1', actor: 'Ann' });
    expect(rows[0].actor).toBe('Unknown');
  });

  it('caps the rows at the limit', () => {
    const many = Array.from({ length: 15 }, (_, i) => ev({ id: 20 - i, orderId: i, type: 'CREATED' }));
    expect(activityRows(many, 10)).toHaveLength(10);
  });

  it('keeps a lone rework row when its inspection is outside the window', () => {
    expect(activityRows([rework], 10).map((r) => r.text)).toEqual(['Sent back to CNC Finishing']);
  });
});

suite('historyRows', () => {
  // The account that pressed the button is not the person who did the work (ADR-32).
  const started = (id: number, op: number, step: string, who: string, actor = 'Ploy') =>
    ev({ id, type: 'STARTED', stepName: step, actor, payload: { operationId: op, labourId: id, labourName: who, labourRole: 'Technician' } });
  const done = (id: number, op: number, step: string, actor = 'Ploy') =>
    ev({ id, type: 'COMPLETED_STEP', stepName: step, actor, payload: { operationId: op, lines: [] } });

  it('shows the person picked at Start as who did the step, and the account as who recorded it', () => {
    const rows = historyRows([
      ev({ id: 1, type: 'CREATED', actor: 'Arthit' }),
      started(2, 10, 'Cleaning', 'Somsak'),
      done(3, 10, 'Cleaning'),
      started(4, 11, 'Packaging', 'Daranee'),
      done(5, 11, 'Packaging'),
      ev({ id: 6, type: 'FINISHED', stepName: 'Packaging', actor: 'Ploy', payload: { operationId: 11 } }),
    ]);
    expect(rows.map((r) => [r.text, r.doneBy, r.recordedBy])).toEqual([
      ['Created', null, 'Arthit'],
      ['Started Cleaning', 'Somsak', 'Ploy'],
      ['Completed Cleaning', 'Somsak', 'Ploy'],
      ['Started Packaging', 'Daranee', 'Ploy'],
      ['Completed Packaging', 'Daranee', 'Ploy'],
      ['Finished', null, 'Ploy'],
    ]);
  });

  it('a rework visit is credited to whoever started that visit, and a failed inspection keeps its rework line', () => {
    const rows = historyRows([
      started(1, 20, 'QC', 'Daranee'),
      ev({ id: 2, type: 'INSPECTION_FAILED', stepName: 'QC', actor: 'Somchai', payload: { operationId: 20, reason: 'Burr', lines: [] } }),
      ev({ id: 3, type: 'REWORK_SENT', payload: { toStepName: 'CNC' } }),
      started(4, 20, 'QC', 'Preecha'),
      done(5, 20, 'QC'),
    ]);
    expect(rows.map((r) => [r.text, r.doneBy])).toEqual([
      ['Started QC', 'Daranee'],
      ['Failed inspection — Burr → sent back to CNC', 'Daranee'],
      ['Started QC', 'Preecha'],
      ['Completed QC', 'Preecha'],
    ]);
  });

  it('events from before people were recorded have no worker and fall back to Unknown for a blank account', () => {
    const rows = historyRows([ev({ id: 1, type: 'STARTED', stepName: 'CNC', actor: ' ', payload: {} }), ev({ id: 2, type: 'COMPLETED_STEP', stepName: 'CNC', payload: {} })]);
    expect(rows.map((r) => [r.text, r.doneBy, r.recordedBy])).toEqual([['Started CNC', null, 'Unknown'], ['Completed CNC', null, 'Unknown']]);
  });
});
