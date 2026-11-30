import { describe, expect, it } from 'vitest';
import {
  decideCancel, decideComplete, decideFail, decideStart, plannedLines,
  type OrderState, type StepDef,
} from '@/modules/production/domain/machine';

const mk = (id: number, name: string, capacity: number, recipe: StepDef['recipe'], isInspection = false): StepDef => ({
  id, stationId: 100 + id, code: `S${id}`, name, sequence: id, capacity, isInspection, needsApproval: false, recipe,
});
// resource ids: 1 powder, 2 argon, 3 SLM, 4 technician
const steps: StepDef[] = [
  mk(1, 'Design Review', 3, [{ resourceId: 10, quantityPerUnit: 1.5 }]),
  mk(2, '3D Printing (SLM)', 2, [
    { resourceId: 1, quantityPerUnit: 0.6 }, { resourceId: 2, quantityPerUnit: 2 },
    { resourceId: 3, quantityPerUnit: 6 }, { resourceId: 4, quantityPerUnit: 0.5 },
  ]),
  mk(3, 'Post-processing', 3, [{ resourceId: 5, quantityPerUnit: 3 }, { resourceId: 4, quantityPerUnit: 1 }]),
  mk(4, 'CNC Finishing', 2, [{ resourceId: 6, quantityPerUnit: 1.5 }, { resourceId: 4, quantityPerUnit: 1 }]),
  mk(5, 'Quality Inspection', 2, [{ resourceId: 7, quantityPerUnit: 0.5 }, { resourceId: 8, quantityPerUnit: 1 }], true),
  mk(6, 'Cleaning & Sterilisation', 2, [{ resourceId: 9, quantityPerUnit: 1 }, { resourceId: 4, quantityPerUnit: 0.5 }]),
  mk(7, 'Packaging & Release', 3, [{ resourceId: 11, quantityPerUnit: 1 }, { resourceId: 4, quantityPerUnit: 0.25 }]),
];
const [, printing, , cnc, qc] = steps;

const order = (o: Partial<OrderState> = {}): OrderState => ({
  id: 1, code: 'MO-1', status: 'ACTIVE', currentStepId: 2, stage: 'WAITING',
  quantity: 4, reworkCount: 0, version: 1, ...o,
});

describe('plannedLines', () => {
  it('scales the recipe by quantity', () => {
    expect(plannedLines(printing, 4)).toEqual([
      { resourceId: 1, quantity: 2.4 }, { resourceId: 2, quantity: 8 },
      { resourceId: 3, quantity: 24 }, { resourceId: 4, quantity: 2 },
    ]);
  });
});

describe('decideStart', () => {
  it('reserves planned lines under capacity', () => {
    const r = decideStart(order(), printing, 1);
    expect(r).toEqual({ ok: true, value: { reserve: plannedLines(printing, 4) } });
  });
  it('rejects at capacity', () => {
    const r = decideStart(order(), printing, 2);
    expect(r).toMatchObject({ ok: false, error: { code: 'AT_CAPACITY', message: '3D Printing (SLM) is at capacity (2/2)' } });
  });
  it('rejects wrong stage and inactive', () => {
    expect(decideStart(order({ stage: 'IN_PROGRESS' }), printing, 0)).toMatchObject({ ok: false, error: { code: 'WRONG_STAGE' } });
    expect(decideStart(order({ status: 'CANCELLED' }), printing, 0)).toMatchObject({ ok: false, error: { code: 'NOT_ACTIVE' } });
  });
  it('rejects a step that is not the current one', () => {
    expect(decideStart(order({ currentStepId: 3 }), printing, 0)).toMatchObject({ ok: false, error: { code: 'WRONG_STAGE' } });
  });
});

describe('decideComplete', () => {
  it('advances to the next step', () => {
    expect(decideComplete(order({ stage: 'IN_PROGRESS' }), steps)).toEqual({ ok: true, value: { nextStepId: 3 } });
  });
  it('finishes at the last step', () => {
    expect(decideComplete(order({ currentStepId: 7, stage: 'IN_PROGRESS' }), steps)).toEqual({ ok: true, value: { finished: true } });
  });
  it('rejects waiting, inactive and unknown step', () => {
    expect(decideComplete(order(), steps)).toMatchObject({ ok: false, error: { code: 'WRONG_STAGE' } });
    expect(decideComplete(order({ status: 'COMPLETED' }), steps)).toMatchObject({ ok: false, error: { code: 'NOT_ACTIVE' } });
    expect(decideComplete(order({ currentStepId: 99, stage: 'IN_PROGRESS' }), steps)).toMatchObject({ ok: false, error: { code: 'WRONG_STAGE' } });
  });
});

describe('decideFail', () => {
  const atQc = order({ currentStepId: 5, stage: 'IN_PROGRESS' });
  it('sends back to an earlier step', () => {
    expect(decideFail(atQc, steps, 2, 'Porosity')).toEqual({ ok: true, value: { reworkOperationId: 2 } });
  });
  it('rejects same, later or unknown targets', () => {
    for (const t of [5, 6, 99]) {
      expect(decideFail(atQc, steps, t, 'Porosity')).toMatchObject({ ok: false, error: { code: 'INVALID_REWORK_TARGET', field: 'reworkOperationId' } });
    }
  });
  it('rejects non-inspection steps', () => {
    expect(decideFail(order({ currentStepId: cnc.id, stage: 'IN_PROGRESS' }), steps, 2, 'x')).toMatchObject({ ok: false, error: { code: 'NOT_INSPECTION' } });
  });
  it('requires a reason', () => {
    expect(decideFail(atQc, steps, 2, '  ')).toMatchObject({ ok: false, error: { code: 'INVALID_INPUT', field: 'reason' } });
  });
  it('rejects waiting and inactive', () => {
    expect(decideFail(order({ currentStepId: qc.id }), steps, 2, 'x')).toMatchObject({ ok: false, error: { code: 'WRONG_STAGE' } });
    expect(decideFail({ ...atQc, status: 'CANCELLED' }, steps, 2, 'x')).toMatchObject({ ok: false, error: { code: 'NOT_ACTIVE' } });
  });
});

describe('decideCancel', () => {
  it('reports whether work was in progress', () => {
    expect(decideCancel(order())).toEqual({ ok: true, value: { wasInProgress: false } });
    expect(decideCancel(order({ stage: 'IN_PROGRESS' }))).toEqual({ ok: true, value: { wasInProgress: true } });
  });
  it('rejects non-active orders', () => {
    expect(decideCancel(order({ status: 'COMPLETED' }))).toMatchObject({ ok: false, error: { code: 'NOT_ACTIVE' } });
  });
});
