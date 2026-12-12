import { Inject, Injectable } from '@nestjs/common';
import type { StoredDomainEvent } from '../domain/notification-events.js';
import {
  NOTIFICATION_HANDLERS,
  type NotificationHandler,
} from './notification-handler.interface.js';

/**
 * Routes an event to every handler that subscribed to it. Handlers are
 * registered through a multi-provider array, so a new audience (for example an
 * SMS handler) is a provider, not a change to this class or to the business
 * services.
 */
@Injectable()
export class NotificationDispatcher {
  private readonly byEventType = new Map<string, NotificationHandler[]>();

  constructor(
    @Inject(NOTIFICATION_HANDLERS) handlers: NotificationHandler[],
  ) {
    for (const handler of handlers) {
      for (const eventType of handler.eventTypes) {
        const registered = this.byEventType.get(eventType) ?? [];
        registered.push(handler);
        this.byEventType.set(eventType, registered);
      }
    }
  }

  handlerCount(eventType: string): number {
    return this.byEventType.get(eventType)?.length ?? 0;
  }

  async dispatch(event: StoredDomainEvent): Promise<void> {
    for (const handler of this.byEventType.get(event.type) ?? []) {
      await handler.handle(event);
    }
  }
}
