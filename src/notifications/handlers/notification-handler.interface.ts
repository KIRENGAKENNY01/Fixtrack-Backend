import type { StoredDomainEvent } from '../domain/notification-events.js';

/** Injection token for every handler that subscribes to domain events. */
export const NOTIFICATION_HANDLERS = Symbol('NotificationHandlers');

/**
 * A subscriber to business events. Adding SMS or a second audience means
 * adding a handler, never touching the work order service.
 */
export interface NotificationHandler {
  readonly eventTypes: readonly string[];
  handle(event: StoredDomainEvent): Promise<void>;
}
