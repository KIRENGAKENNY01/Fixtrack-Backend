import { AsyncLocalStorage } from 'node:async_hooks';
import type { NextFunction, Request, Response } from 'express';

/**
 * The request-scoped facts an audit row needs but a service method should not
 * have to receive as parameters. AsyncLocalStorage keeps them available
 * anywhere inside the request without widening every service signature or
 * making the audit service depend on Express.
 */
export interface RequestAuditContext {
  ipAddress: string | null;
  userAgent: string | null;
}

const storage = new AsyncLocalStorage<RequestAuditContext>();

export function runWithRequestAuditContext<T>(
  context: RequestAuditContext,
  callback: () => T,
): T {
  return storage.run(context, callback);
}

export function currentRequestAuditContext(): RequestAuditContext | undefined {
  return storage.getStore();
}

/** `::ffff:127.0.0.1` is the same client as `127.0.0.1`; store it that way. */
export function normaliseIpAddress(value: string | undefined | null): string | null {
  if (!value) {
    return null;
  }

  const ip = value.startsWith('::ffff:') ? value.slice('::ffff:'.length) : value;

  return ip.slice(0, 45);
}

/**
 * Express middleware, registered once in configureApp. It runs before the
 * guards, so a rejected request is still inside a context when it is audited.
 */
export function requestAuditContextMiddleware(
  request: Request,
  _response: Response,
  next: NextFunction,
): void {
  const userAgent = request.headers['user-agent'];

  runWithRequestAuditContext(
    {
      ipAddress: normaliseIpAddress(request.ip ?? request.socket?.remoteAddress),
      userAgent: typeof userAgent === 'string' ? userAgent.slice(0, 512) : null,
    },
    next,
  );
}
