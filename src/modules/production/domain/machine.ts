import { err, ok, type Result } from '@/shared/result';
import { roundQty } from '@/shared/qty';
import type { Line } from '@/modules/inventory';

export type OrderStatus = 'ACTIVE' | 'COMPLETED' | 'CANCELLED';
/** APPROVAL (ADR-43): the step's work is done and waits for the customer's approval. */
export type Stage = 'WAITING' | 'IN_PROGRESS' | 'APPROVAL';
export type Priority = 'NORMAL' | 'URGENT';
/**
 * The engine's view of an order. `currentStepId` is the id of the current **operation** on the
 * order's own route (StepDef.id), not the station id the orders table keeps for the board.
 */
export type OrderState = {
  id: number; code: string; status: OrderStatus; currentStepId: number | null; stage: Stage | null;
  quantity: number; reworkCount: number; version: number;
};
/**
 * One operation of an order's copied route. `id` is the operation id; `code`, `name` and
 * `capacity` are the station's (capacity is the station's current one: it belongs to the station,
 * not the order); `isInspection` and `recipe` come from the copy.
 */
export type StepDef = {
  id: number; stationId: number; code: string; name: string; sequence: number;
  /** In-progress limit at the station now (ADR-34); null means no limit. */
  capacity: number | null; isInspection: boolean;
  /** ADR-43: completing this step asks the customer to approve before the order moves on. */
  needsApproval: boolean;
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
  if (step.capacity === 0) {
    return err('AT_CAPACITY', `${step.name} has no capacity — add a machine or a person in Setup, or change how its capacity is set`);
  }
  if (step.capacity !== null && inProgressAtStep >= step.capacity) {
    return err('AT_CAPACITY', `${step.name} is at capacity (${inProgressAtStep}/${step.capacity})`);
  }
  return ok({ reserve: plannedLines(step, order.quantity) });
}

const nextAfter = (steps: StepDef[], current: StepDef) =>
  steps.filter((s) => s.sequence > current.sequence).sort((a, b) => a.sequence - b.sequence)[0];

/**
 * Complete the current step: on to the next one, finished after the last, or (ADR-43) held for the
 * customer's approval when the step needs it, the order has a customer, and a step follows.
 */
export function decideComplete(
  order: OrderState,
  steps: StepDef[],
  hasCustomer = false,
): Result<{ nextStepId: number } | { finished: true } | { awaitApproval: true }> {
  if (order.status !== 'ACTIVE') return notActive();
  const current = steps.find((s) => s.id === order.currentStepId);
  if (order.stage !== 'IN_PROGRESS' || !current) return err('WRONG_STAGE', 'Order must be in progress to complete');
  const next = nextAfter(steps, current);
  if (next && current.needsApproval && hasCustomer) return ok({ awaitApproval: true as const });
  return next ? ok({ nextStepId: next.id }) : ok({ finished: true as const });
}

/** ADR-43: the customer approves the held step; the order waits at the next one. */
export function decideApprove(order: OrderState, steps: StepDef[]): Result<{ nextStepId: number }> {
  if (order.status !== 'ACTIVE') return notActive();
  const current = steps.find((s) => s.id === order.currentStepId);
  if (order.stage !== 'APPROVAL' || !current) return err('WRONG_STAGE', 'This order is not waiting for approval');
  const next = nextAfter(steps, current);
  if (!next) return err('WRONG_STAGE', 'This order has no step after the approval');
  return ok({ nextStepId: next.id });
}

/** ADR-43: the customer asks for changes; the same step is done again. A reason is required. */
export function decideRequestChanges(order: OrderState, reason: string): Result<void> {
  if (order.status !== 'ACTIVE') return notActive();
  if (order.stage !== 'APPROVAL') return err('WRONG_STAGE', 'This order is not waiting for approval');
  if (reason.trim() === '') return err('INVALID_INPUT', 'Say what should change', 'reason');
  return ok(undefined);
}

export function decideFail(
  order: OrderState,
  steps: StepDef[],
  reworkOperationId: number,
  reason: string,
): Result<{ reworkOperationId: number }> {
  if (order.status !== 'ACTIVE') return notActive();
  const current = steps.find((s) => s.id === order.currentStepId);
  if (order.stage !== 'IN_PROGRESS' || !current) return err('WRONG_STAGE', 'Order must be in progress to fail inspection');
  if (!current.isInspection) return err('NOT_INSPECTION', 'Only inspection steps can fail an order');
  if (reason.trim() === '') return err('INVALID_INPUT', 'Enter a reason for the failed inspection', 'reason');
  // `steps` is this order's route, so an operation of another order is simply not found.
  const target = steps.find((s) => s.id === reworkOperationId);
  if (!target || target.sequence >= current.sequence) {
    return err('INVALID_REWORK_TARGET', 'Rework must go to an earlier operation on this order\'s route', 'reworkOperationId');
  }
  return ok({ reworkOperationId: target.id });
}

export function decideCancel(order: OrderState): Result<{ wasInProgress: boolean }> {
  if (order.status !== 'ACTIVE') return notActive();
  return ok({ wasInProgress: order.stage === 'IN_PROGRESS' });
}
