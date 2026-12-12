import type { MaintenanceStatus } from '../../common/enums/maintenance-status.enum.js';

/**
 * The domain facts other modules publish. They are deliberately named after
 * what happened in the business, not after a notification: a single event may
 * notify two different people on two different channels.
 */
export const DOMAIN_EVENT_TYPES = [
  'work-order.assigned',
  'work-order.reassigned',
  'work-order.details-updated',
  'work-order.accepted',
  'work-order.started',
  'work-order.on-hold',
  'work-order.resumed',
  'work-order.submitted',
  'work-order.changes-requested',
  'work-order.completed',
  'work-order.cancelled',
  'work-order.deadline-approaching',
  'work-order.overdue',
  'maintenance-request.created',
  'maintenance-request.status-changed',
  'maintenance-request.assigned',
] as const;

export type DomainEventType = (typeof DOMAIN_EVENT_TYPES)[number];

/**
 * Payloads carry ids only. Handlers load the current row themselves, so an
 * event that sits in the outbox for a moment cannot notify stale details, and
 * the outbox table never becomes a copy of the business tables.
 */
export interface WorkOrderEventPayload {
  workOrderId: string;
  /** Present on `work-order.cancelled` and `work-order.on-hold`. */
  reason?: string;
  /** Field names, on `work-order.details-updated`. */
  changedFields?: string[];
  /** ISO instant of the deadline, on `work-order.deadline-approaching`. */
  deadline?: string;
  /** The submission under review, on `work-order.submitted`. */
  submissionId?: string;
}

export interface MaintenanceRequestEventPayload {
  requestId: string;
  from?: MaintenanceStatus;
  to?: MaintenanceStatus;
  technicianId?: string;
}

export type DomainEventInput =
  | {
      type: `work-order.${string}`;
      payload: WorkOrderEventPayload;
      /** Only time-driven publishers set this, to make one deadline single-shot. */
      dedupeKey?: string;
    }
  | {
      type: `maintenance-request.${string}`;
      payload: MaintenanceRequestEventPayload;
      dedupeKey?: string;
    };

/** An event as it is stored in the outbox and handed to the handlers. */
export interface StoredDomainEvent {
  id: string;
  type: string;
  aggregateType: string;
  aggregateId: string;
  payload: unknown;
  occurredAt: Date;
}

/** Narrows the JSON column back to the ids the handlers expect. */
export function readPayload<T extends object>(payload: unknown): Partial<T> {
  return typeof payload === 'object' && payload !== null
    ? (payload as Partial<T>)
    : {};
}
