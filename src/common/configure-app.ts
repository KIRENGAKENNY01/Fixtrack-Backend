import { Logger, ValidationPipe, type INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config'; // to get environment variables
import type { NextFunction, Request, Response } from 'express';
import { requestAuditContextMiddleware } from './context/request-audit-context.js';

const httpLogger = new Logger('HttpRequest');

function requestLogMiddleware(
  request: Request,
  response: Response,
  next: NextFunction,
): void {
  const startedAt = Date.now();
  response.once('finish', () => {
    const record = JSON.stringify({
      event: 'http_request',
      method: request.method,
      path: request.path,
      statusCode: response.statusCode,
      durationMs: Date.now() - startedAt,
    });
    if (response.statusCode >= 500) {
      httpLogger.error(record);
    } else if (response.statusCode >= 400) {
      httpLogger.warn(record);
    } else {
      httpLogger.log(record);
    }
  });
  next();
}

function normalizeTrustedOrigin(value: string): string {
  let parsed: URL;
  try {
    parsed = new URL(value.trim());
  } catch {
    throw new Error(`Invalid trusted origin "${value}": expected an absolute HTTP(S) origin.`);
  }
  if (
    !['http:', 'https:'].includes(parsed.protocol) ||
    !parsed.host ||
    parsed.username ||
    parsed.password ||
    (parsed.pathname !== '' && parsed.pathname !== '/') ||
    parsed.search ||
    parsed.hash
  ) {
    throw new Error(
      `Invalid trusted origin "${value}": configure only scheme://host[:port], without a path, query string, or fragment.`,
    );
  }
  return parsed.origin;
}

/**
 * App-wide HTTP setup. Kept out of `main.ts` so end-to-end tests exercise the
 * same pipes and CORS policy as the running application.
 */
export function configureApp(app: INestApplication): void {
  const configService = app.get(ConfigService);
  const frontendUrl = configService.get<string>('FRONTEND_URL');
  const nodeEnv = configService.get<string>('NODE_ENV') ?? 'development';

  // CSRF protection (official NestJS built-in, origin-based). Runs as a
  // framework-level check for state-changing requests. Trusted origins are the
  // application's own frontends, never wildcards.
  const trustedOrigins = new Set<string>();
  if (frontendUrl) {
    trustedOrigins.add(normalizeTrustedOrigin(frontendUrl));
  }
  const extraOrigins = [
    configService.get<string>('CSRF_TRUSTED_ORIGINS'),
    configService.get<string>('TRUSTED_ORIGINS'),
    configService.get<string>('TRUSTED_ORIGIN'),
  ]
    .filter((value): value is string => Boolean(value))
    .flatMap((value) => value.split(','))
    .map((value) => value.trim())
    .filter(Boolean);
  for (const origin of extraOrigins) {
    trustedOrigins.add(normalizeTrustedOrigin(origin));
  }

  // Development and test defaults for the application's own frontends.
  if (nodeEnv !== 'production') {
    for (const origin of [
      'http://localhost:6006',
      'http://127.0.0.1:6006',
      'http://localhost:3000',
      'http://127.0.0.1:3000',
      'http://localhost:3001',
      'http://127.0.0.1:3001',
    ]) {
      trustedOrigins.add(normalizeTrustedOrigin(origin));
    }
  }

  // CORS and CSRF use the same explicit origin allowlist. In production this
  // is FRONTEND_URL plus any individually configured additional origins.
  app.enableCors({
    origin: Array.from(trustedOrigins),
    credentials: true,
    allowedHeaders: [
      'Content-Type',
      'Authorization',
      'X-FixTrack-Auth',
      'X-CSRF-Token',
    ],
  });

  app.enableCsrfProtection({
    trustedOrigins: Array.from(trustedOrigins),
  });

  // Nest's ConsoleLogger writes JSON records to stdout/stderr; Render captures
  // these independently of Observe. Log paths without query strings or bodies.
  app.use(requestLogMiddleware);

  // Register after CSRF so no state-changing request can bypass the check by
  // being answered by application middleware first.
  app.use(requestAuditContextMiddleware);

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      transform: true,
      forbidNonWhitelisted: true,
      transformOptions: { enableImplicitConversion: false },
    }),
  );
  app.enableShutdownHooks();
}
