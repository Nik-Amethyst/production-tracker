export type EventType =
  | 'CREATED' | 'STARTED' | 'COMPLETED_STEP' | 'INSPECTION_FAILED'
  | 'REWORK_SENT' | 'FINISHED' | 'CANCELLED'
  /** ADR-43: a step's work waits for, gets, or is refused the customer's approval. */
  | 'APPROVAL_REQUESTED' | 'APPROVED' | 'CHANGES_REQUESTED'
  /** ADR-50: the customer order it belongs to was shipped. */
  | 'SHIPPED';

export type NewEvent = {
  orderId: number;
  orderCode: string;
  type: EventType;
  stepId: number | null;
  stepName: string | null;
  payload?: Record<string, unknown>;
  actor: string | null;
  at: string;
};

export type OrderEvent = NewEvent & { id: number; payload: Record<string, unknown> };
