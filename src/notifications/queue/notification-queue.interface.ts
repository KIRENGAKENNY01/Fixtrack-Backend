/** Injection token for the delivery queue driver. */
export const NOTIFICATION_QUEUE = Symbol('NotificationQueue');

/** Delivers one `notification_deliveries` row. Never called inline by a request. */
export type NotificationJobHandler = (deliveryId: string) => Promise<void>;

export type NotificationQueueDriver = 'bullmq' | 'inline';

/**
 * The queue boundary. The rest of the application only ever enqueues a
 * delivery id; whether that id travels through Redis or through an in-process
 * tick is a deployment detail.
 */
export interface NotificationQueue {
  readonly driver: NotificationQueueDriver;
  /** Hands a delivery to the worker. Must not throw: the sweeper retries. */
  enqueue(deliveryId: string): Promise<void>;
  /** Called once during startup so the driver can feed the processor. */
  registerProcessor(handler: NotificationJobHandler): void;
  close(): Promise<void>;
}
