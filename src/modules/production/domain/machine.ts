import { err, ok, type Result } from '@/shared/result';
import { roundQty } from '@/shared/qty';
import type { Line } from '@/modules/inventory';

export type OrderStatus = 'ACTIVE' | 'COMPLETED' | 'CANCELLED';
export type Stage = 'WAITING' | 'IN_PROGRESS';
export type Priority = 'NORMAL' | 'URGENT';
export type OrderState = {
  id: number; code: string; status: OrderStatus; currentStepId: number | null; stage: Stage | null;
  quantity: number; reworkCount: number; version: number;
};
export type StepDef = {
  id: number; code: string; name: string; sequence: number; capacity: number; isInspection: boolean;
  recipe: { resourceId: number; quantityPerUnit: number }[];
};

/** All recipe lines (every resource kind) scaled by quantity. */
export function plannedLines(step: StepDef, quantity: number): Line[] {
  return step.recipe.map((r) => ({ resourceId: r.resourceId, quantity: roundQty(r.quantityPerUnit * quantity) }));
}

const notActive = () => err('NOT_ACTIVE', 'Order is not active');

export function decideStart(order: OrderState, step: StepDef, inProgressAtStep: number): Result<{ reserve: Line[] }> {
  if (order.status !== 'ACTIVE') return notActive();
  if (order.stage !== 'WAITING' || order.currentStepId !== step.id) {
    return err('WRONG_STAGE', 'Order must be waiting to start');
  }
  if (inProgressAtStep >= step.capacity) {
    return err('AT_CAPACITY', `${step.name} is at capacity (${inProgressAtStep}/${step.capacity})`);
  }
  return ok({ reserve: plannedLines(step, order.quantity) });
}

export function decideComplete(
  order: OrderState,
  steps: StepDef[],
): Result<{ nextStepId: number } | { finished: true }> {
  if (order.status !== 'ACTIVE') return notActive();
  const current = steps.find((s) => s.id === order.currentStepId);
  if (order.stage !== 'IN_PROGRESS' || !current) return err('WRONG_STAGE', 'Order must be in progress to complete');
  const next = steps
    .filter((s) => s.sequence > current.sequence)
    .sort((a, b) => a.sequence - b.sequence)[0];
  return next ? ok({ nextStepId: next.id }) : ok({ finished: true as const });
}

export function decideFail(
  order: OrderState,
  steps: StepDef[],
  reworkStepId: number,
  reason: string,
): Result<{ reworkStepId: number }> {
  if (order.status !== 'ACTIVE') return notActive();
  const current = steps.find((s) => s.id === order.currentStepId);
  if (order.stage !== 'IN_PROGRESS' || !current) return err('WRONG_STAGE', 'Order must be in progress to fail inspection');
  if (!current.isInspection) return err('NOT_INSPECTION', 'Only inspection steps can fail an order');
  if (reason.trim() === '') return err('INVALID_INPUT', 'Enter a reason for the failed inspection', 'reason');
  const target = steps.find((s) => s.id === reworkStepId);
  if (!target || target.sequence >= current.sequence) {
    return err('INVALID_REWORK_TARGET', 'Rework must go to an earlier step', 'reworkStepId');
  }
  return ok({ reworkStepId: target.id });
}

export function decideCancel(order: OrderState): Result<{ wasInProgress: boolean }> {
  if (order.status !== 'ACTIVE') return notActive();
  return ok({ wasInProgress: order.stage === 'IN_PROGRESS' });
}
