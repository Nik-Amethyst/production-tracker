export type EventType =
  | 'CREATED' | 'STARTED' | 'COMPLETED_STEP' | 'INSPECTION_FAILED'
  | 'REWORK_SENT' | 'FINISHED' | 'CANCELLED';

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
