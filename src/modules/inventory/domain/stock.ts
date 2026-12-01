import { err, ok, type Result } from '@/shared/result';
import { roundQty } from '@/shared/qty';

/** PRODUCT (ADR-47): a product's own stock item, so other products can use it as a component. */
export type ResourceKind = 'MATERIAL' | 'MACHINE' | 'PRODUCT';

/** Kept in stock with lots and reservations: materials, and products made as components (ADR-47). */
export const isStocked = (kind: string): boolean => kind === 'MATERIAL' || kind === 'PRODUCT';
export type Line = { resourceId: number; quantity: number };
export type MovementRef = {
  orderId: number;
  orderCode: string;
  stepId: number;
  actor: string | null;
  at: string;
};
export type ResourceView = {
  id: number;
  code: string;
  name: string;
  kind: ResourceKind;
  /** The stock unit's code (e.g. `kg`). */
  unit: string;
  uomId: number;
  description: string;
  active: boolean;
  onHand: number;
  reserved: number;
  /** What is left in lots on hold (ADR-27): on hand, but not available. */
  held: number;
  /** What is left in expired lots that are not also on hold (ADR-35): on hand, but not available. */
  expired: number;
  /** Each received lot carries an expiry date (ADR-35). */
  hasExpiry: boolean;
  /** ADR-47: every receipt or finished order of it carries a lot number. */
  hasLot: boolean;
  /** ADR-47: every unit carries its own serial number. */
  hasSerial: boolean;
  /** Kind PRODUCT: the product it is. */
  productId: number | null;
  /**
   * onHand − reserved − held. Below zero when a lot is held after its stock was reserved: the
   * checks need the real figure, so pages clamp it to 0 for display.
   */
  available: number;
  lowStockThreshold: number | null;
  isLow: boolean;
  /** Edit lock (ADR-33). Optional so tests can build views by hand. */
  version?: number;
};

function sumByResource(lines: Line[]): Map<number, number> {
  const m = new Map<number, number>();
  for (const l of lines) m.set(l.resourceId, roundQty((m.get(l.resourceId) ?? 0) + l.quantity));
  return m;
}

export function checkCanReserve(resources: ResourceView[], lines: Line[]): Result<void> {
  for (const [id, need] of sumByResource(lines)) {
    const r = resources.find((x) => x.id === id);
    if (!r) return err('NOT_FOUND', `Resource ${id} not found`);
    if (!isStocked(r.kind)) continue;
    if (need > r.available) {
      return err('INSUFFICIENT_STOCK', `${r.name}: need ${need} ${r.unit}, available ${r.available} ${r.unit}`);
    }
  }
  return ok(undefined);
}

export function checkCanConsume(
  resources: ResourceView[],
  ownReserved: Line[],
  actual: Line[],
): Result<void> {
  for (const l of actual) {
    if (!Number.isFinite(l.quantity) || l.quantity < 0) {
      return err('INVALID_INPUT', 'Actual quantity must be a number of 0 or more', 'quantity');
    }
  }
  const own = sumByResource(ownReserved);
  for (const [id, used] of sumByResource(actual)) {
    const r = resources.find((x) => x.id === id);
    if (!r) return err('NOT_FOUND', `Resource ${id} not found`);
    if (!isStocked(r.kind)) continue;
    const allowed = roundQty(r.available + (own.get(id) ?? 0));
    if (used > allowed) {
      return err('OVER_AVAILABLE', `${r.name}: used ${used} ${r.unit}, only ${allowed} ${r.unit} available`);
    }
  }
  return ok(undefined);
}
