import { describe, expect, it } from 'vitest';
import type { OrderCard } from '@/modules/production';
import { stepsDone, whereText } from '@/lib/item-progress';
import { caseLabel, forCustomer, itemsText } from '@/lib/portal-orders';

/** Where an item is, in the customer's words (ADR-42, ADR-43). */
const route = ['Design Review', '3D Printing', 'CNC Finishing'].map((name, i) => ({ id: i + 1, name }));
const card = (over: Partial<OrderCard>): OrderCard => ({
  id: 1, code: 'ORD-0001', product: 'Cranial plate', quantity: 1, route, status: 'ACTIVE', stage: 'WAITING',
  stepName: 'Design Review', operation: { id: 1, name: 'Design Review', capacity: 2, recipe: [{ resourceId: 1, quantityPerUnit: 2 }] },
  labour: { id: 3, name: 'Kanya' }, machine: { id: 4, code: 'CNC-01', name: 'CNC' },
  shortages: [{ resourceId: 1, name: 'Ti powder', need: 3, available: 0.4 }],
  ...over,
} as unknown as OrderCard);

describe('stepsDone and whereText', () => {
  it('waiting or in progress: the current step is not done yet', () => {
    expect(stepsDone(card({}))).toBe(0);
    expect(whereText(card({}))).toBe('Waiting for Design Review · step 1 of 3');
    expect(whereText(card({ stage: 'IN_PROGRESS' }))).toBe('In progress at Design Review · step 1 of 3');
  });
  it('waiting for approval: the step is done, only the answer is missing', () => {
    const o = card({ stage: 'APPROVAL' });
    expect(stepsDone(o)).toBe(1);
    expect(whereText(o)).toBe('Waiting for your approval of Design Review · step 1 of 3 done');
  });
  it('finished and cancelled', () => {
    expect(stepsDone(card({ status: 'COMPLETED', operation: null }))).toBe(3);
    expect(whereText(card({ status: 'COMPLETED' }))).toBe('Finished');
    expect(whereText(card({ status: 'CANCELLED' }))).toBe('Cancelled');
  });
});

describe('forCustomer', () => {
  it('keeps what the customer sees and drops who, which machine, stock and the recipe', () => {
    const o = forCustomer(card({}));
    expect(o).toMatchObject({ code: 'ORD-0001', product: 'Cranial plate', stage: 'WAITING', labour: null, machine: null, shortages: [] });
    expect(o.operation).toMatchObject({ id: 1, name: 'Design Review', recipe: [], capacity: null });
    expect(JSON.stringify(o)).not.toMatch(/Kanya|CNC-01|available|quantityPerUnit/);
  });
});

describe('labels', () => {
  it('itemsText and caseLabel', () => {
    expect(itemsText([card({}), card({ product: 'Knee guide', quantity: 3 })])).toBe('Cranial plate × 1, Knee guide × 3');
    expect(caseLabel('LSMC-77')).toBe('Case LSMC-77');
    expect(caseLabel('CASE-2611-08')).toBe('CASE-2611-08');
    expect(caseLabel(' case 12 ')).toBe('case 12');
  });
});
