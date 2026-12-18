import { plainToInstance } from 'class-transformer';
import {
  IsBoolean,
  IsEnum,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUrl,
  Matches,
  Max,
  Min,
  MinLength,
  validateSync,
} from 'class-validator';

export enum NodeEnvironment {
  Development = 'development',
  Test = 'test',
  Production = 'production',
}

const DURATION_PATTERN = /^\d+(ms|s|m|h|d)$/;

const DEFAULTS = {
  NODE_ENV: NodeEnvironment.Development,
  PORT: 3000,
  DATABASE_POOL_MAX: 5,
  DATABASE_POOL_CONNECTION_TIMEOUT_MS: 5000,
  DATABASE_POOL_IDLE_TIMEOUT_MS: 30000,
  JWT_ACCESS_TOKEN_EXPIRATION: '15m',
  JWT_REFRESH_TOKEN_EXPIRATION: '7d',
  BCRYPT_SALT_ROUNDS: 12,
  SMTP_PORT: 587,
  SMTP_SECURE: false,
  SMTP_CONNECTION_TIMEOUT_MS: 8000,
  SMTP_GREETING_TIMEOUT_MS: 8000,
  SMTP_SOCKET_TIMEOUT_MS: 10000,
  NOTIFICATIONS_SCHEDULER_ENABLED: true,
  NOTIFICATIONS_POLL_INTERVAL_MS: 5000,
  NOTIFICATIONS_MAX_ATTEMPTS: 5,
  NOTIFICATIONS_RETRY_BASE_DELAY_MS: 30000,
  NOTIFICATIONS_DEADLINE_WINDOW_HOURS: 24,
  NOTIFICATIONS_DEADLINE_SCAN_INTERVAL_MS: 600000,
  NOTIFICATIONS_WORKER_ENABLED: true,
  NOTIFICATIONS_WORKER_CONCURRENCY: 5,
  NOTIFICATIONS_ENQUEUE_TIMEOUT_MS: 2000,
} as const;

/**
 * Shape of the environment the application is allowed to start with.
 * Validated once by ConfigModule, so any provider can use `getOrThrow`
 * without repeating null checks.
 */
export class EnvironmentVariables {
  @IsOptional()
  @IsEnum(NodeEnvironment)
  NODE_ENV: NodeEnvironment = NodeEnvironment.Development;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(65535)
  PORT = 3000;

  @IsString()
  @MinLength(1, { message: 'DATABASE_URL is required' })
  DATABASE_URL!: string;

  /** Optional direct PostgreSQL URL for schema operations that need a session. */
  @IsOptional()
  @IsString()
  @MinLength(1)
  DIRECT_URL?: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(100)
  DATABASE_POOL_MAX = 5;

  @IsOptional()
  @IsInt()
  @Min(100)
  @Max(60000)
  DATABASE_POOL_CONNECTION_TIMEOUT_MS = 5000;

  @IsOptional()
  @IsInt()
  @Min(1000)
  @Max(600000)
  DATABASE_POOL_IDLE_TIMEOUT_MS = 30000;

  @IsString()
  @MinLength(32, { message: 'JWT_SECRET must be at least 32 characters long' })
  JWT_SECRET!: string;

  @IsOptional()
  @IsString()
  @Matches(DURATION_PATTERN, {
    message: 'JWT_ACCESS_TOKEN_EXPIRATION must look like 900s, 15m, 12h or 7d',
  })
  JWT_ACCESS_TOKEN_EXPIRATION = '15m';

  @IsString()
  @MinLength(32, { message: 'JWT_REFRESH_SECRET must be at least 32 characters long' })
  JWT_REFRESH_SECRET!: string;

  @IsOptional()
  @IsString()
  @Matches(DURATION_PATTERN, {
    message: 'JWT_REFRESH_TOKEN_EXPIRATION must look like 900s, 15m, 12h or 7d',
  })
  JWT_REFRESH_TOKEN_EXPIRATION = '7d';

  @IsOptional()
  @IsInt()
  @Min(4)
  @Max(15)
  BCRYPT_SALT_ROUNDS = 12;

  @IsOptional()
  @IsUrl({ require_tld: false })
  FRONTEND_URL?: string;

  /**
   * Comma-separated list of additional trusted origins for CSRF protection.
   * The configured FRONTEND_URL is always trusted. Never use wildcards.
   */
  @IsOptional()
  @IsString()
  CSRF_TRUSTED_ORIGINS?: string;

  /**
   * Directory the local storage provider writes uploaded files to. Relative
   * paths resolve against the working directory; set this to a mounted volume
   * in a container.
   */
  @IsOptional()
  @IsString()
  STORAGE_LOCAL_ROOT?: string;

  /**
   * Redis for the notification queue. Without it the queue falls back to the
   * in-process driver, which is correct but does not survive a restart of the
   * process (the delivery rows still do).
   */
  @IsOptional()
  @IsString()
  REDIS_URL?: string;

  /** Split Redis settings are useful with managed services such as Upstash. */
  @IsOptional()
  @IsString()
  REDIS_HOST?: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(65535)
  REDIS_PORT = 6379;

  @IsOptional()
  @IsString()
  REDIS_USERNAME?: string;

  @IsOptional()
  @IsString()
  REDIS_PASSWORD?: string;

  @IsOptional()
  @IsBoolean()
  REDIS_TLS = false;

  @IsOptional()
  @IsIn(['bullmq', 'inline'])
  NOTIFICATIONS_QUEUE_DRIVER?: 'bullmq' | 'inline';

  /** Set false on the API service when using the dedicated worker service. */
  @IsOptional()
  @IsBoolean()
  NOTIFICATIONS_WORKER_ENABLED = true;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(100)
  NOTIFICATIONS_WORKER_CONCURRENCY = 5;

  @IsOptional()
  @IsInt()
  @Min(100)
  @Max(30000)
  NOTIFICATIONS_ENQUEUE_TIMEOUT_MS = 2000;

  @IsOptional()
  @IsBoolean()
  NOTIFICATIONS_SCHEDULER_ENABLED = true;

  @IsOptional()
  @IsInt()
  @Min(1000)
  NOTIFICATIONS_POLL_INTERVAL_MS = 5000;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(20)
  NOTIFICATIONS_MAX_ATTEMPTS = 5;

  @IsOptional()
  @IsInt()
  @Min(1000)
  NOTIFICATIONS_RETRY_BASE_DELAY_MS = 30000;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(720)
  NOTIFICATIONS_DEADLINE_WINDOW_HOURS = 24;

  @IsOptional()
  @IsInt()
  @Min(60000)
  NOTIFICATIONS_DEADLINE_SCAN_INTERVAL_MS = 600000;

  /** SMTP transport. Without SMTP_HOST, email deliveries are marked SKIPPED. */
  @IsOptional()
  @IsString()
  SMTP_HOST?: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(65535)
  SMTP_PORT = 587;

  @IsOptional()
  @IsBoolean()
  SMTP_SECURE = false;

  @IsOptional()
  @IsString()
  SMTP_USER?: string;

  @IsOptional()
  @IsString()
  SMTP_PASSWORD?: string;

  @IsOptional()
  @IsInt()
  @Min(1000)
  @Max(120000)
  SMTP_CONNECTION_TIMEOUT_MS = 8000;

  @IsOptional()
  @IsInt()
  @Min(1000)
  @Max(120000)
  SMTP_GREETING_TIMEOUT_MS = 8000;

  @IsOptional()
  @IsInt()
  @Min(1000)
  @Max(600000)
  SMTP_SOCKET_TIMEOUT_MS = 10000;

  @IsOptional()
  @IsString()
  MAIL_FROM?: string;

  @IsOptional()
  @IsString()
  OBSERVE_APP_KEY?: string;

  @IsOptional()
  @IsString()
  OBSERVE_APP_SECRET?: string;
}

function numberFromEnvironment(
  provided: Record<string, unknown>,
  key: string,
): Record<string, unknown> {
  return provided[key] === undefined ? {} : { [key]: Number(provided[key]) };
}

function booleanFromEnvironment(
  provided: Record<string, unknown>,
  key: string,
): Record<string, unknown> {
  if (provided[key] === undefined) {
    return {};
  }

  const raw = provided[key];

  if (typeof raw !== 'string') {
    // Not something a boolean can be parsed from: leave it for the validator.
    return { [key]: raw };
  }

  const value = raw.toLowerCase();

  if (value === 'true' || value === '1') {
    return { [key]: true };
  }

  if (value === 'false' || value === '0') {
    return { [key]: false };
  }

  // Anything else is passed through unchanged so @IsBoolean() rejects it
  // instead of the application silently treating a typo as false.
  return { [key]: provided[key] };
}

/**
 * Configuration sources are `process.env`-shaped maps whose values are all
 * strings. Numbers are converted here, with defaults applied before
 * validation, so a bad value produces one clear startup error.
 */
export function validateEnvironment(config: Record<string, unknown>): EnvironmentVariables {
  const provided = Object.fromEntries(
    Object.entries(config).filter(([, value]) => value !== undefined && value !== ''),
  );

  const hasSplitRedisSettings = [
    'REDIS_USERNAME',
    'REDIS_PASSWORD',
  ].some((key) => provided[key] !== undefined) ||
    provided.REDIS_HOST !== undefined ||
    ['true', '1'].includes(String(provided.REDIS_TLS ?? '').toLowerCase());
  if (!provided.REDIS_URL && (provided.REDIS_HOST || hasSplitRedisSettings)) {
    if (typeof provided.REDIS_HOST !== 'string' || provided.REDIS_HOST.trim() === '') {
      throw new Error('REDIS_HOST is required when split Redis settings are used');
    }

    const tls = String(provided.REDIS_TLS ?? 'false').toLowerCase();
    const scheme = tls === 'true' || tls === '1' ? 'rediss' : 'redis';
    const username = typeof provided.REDIS_USERNAME === 'string'
      ? provided.REDIS_USERNAME
      : provided.REDIS_PASSWORD
        ? 'default'
        : '';
    const password = typeof provided.REDIS_PASSWORD === 'string' ? provided.REDIS_PASSWORD : '';
    const credentials = username || password
      ? `${encodeURIComponent(username || 'default')}${password ? `:${encodeURIComponent(password)}` : ''}@`
      : '';
    const port = provided.REDIS_PORT ?? 6379;
    provided.REDIS_URL = `${scheme}://${credentials}${provided.REDIS_HOST}:${port}`;
  }

  const merged = {
    ...DEFAULTS,
    ...provided,
    ...(provided.PORT === undefined ? {} : { PORT: Number(provided.PORT) }),
    ...(provided.BCRYPT_SALT_ROUNDS === undefined
      ? {}
      : { BCRYPT_SALT_ROUNDS: Number(provided.BCRYPT_SALT_ROUNDS) }),
    ...numberFromEnvironment(provided, 'DATABASE_POOL_MAX'),
    ...numberFromEnvironment(provided, 'DATABASE_POOL_CONNECTION_TIMEOUT_MS'),
    ...numberFromEnvironment(provided, 'DATABASE_POOL_IDLE_TIMEOUT_MS'),
    // ConfigModule hands over strings; numbers and booleans are converted here
    // so validation reports a bad value instead of accepting "false" as truthy.
    ...numberFromEnvironment(provided, 'SMTP_PORT'),
    ...numberFromEnvironment(provided, 'SMTP_CONNECTION_TIMEOUT_MS'),
    ...numberFromEnvironment(provided, 'SMTP_GREETING_TIMEOUT_MS'),
    ...numberFromEnvironment(provided, 'SMTP_SOCKET_TIMEOUT_MS'),
    ...numberFromEnvironment(provided, 'NOTIFICATIONS_POLL_INTERVAL_MS'),
    ...numberFromEnvironment(provided, 'NOTIFICATIONS_MAX_ATTEMPTS'),
    ...numberFromEnvironment(provided, 'NOTIFICATIONS_RETRY_BASE_DELAY_MS'),
    ...numberFromEnvironment(provided, 'NOTIFICATIONS_DEADLINE_WINDOW_HOURS'),
    ...numberFromEnvironment(provided, 'NOTIFICATIONS_DEADLINE_SCAN_INTERVAL_MS'),
    ...numberFromEnvironment(provided, 'REDIS_PORT'),
    ...numberFromEnvironment(provided, 'NOTIFICATIONS_WORKER_CONCURRENCY'),
    ...numberFromEnvironment(provided, 'NOTIFICATIONS_ENQUEUE_TIMEOUT_MS'),
    ...booleanFromEnvironment(provided, 'SMTP_SECURE'),
    ...booleanFromEnvironment(provided, 'REDIS_TLS'),
    ...booleanFromEnvironment(provided, 'NOTIFICATIONS_WORKER_ENABLED'),
    ...booleanFromEnvironment(provided, 'NOTIFICATIONS_SCHEDULER_ENABLED'),
  };

  const validated = plainToInstance(EnvironmentVariables, merged);
  const errors = validateSync(validated, { skipMissingProperties: false });

  if (errors.length > 0) {
    const details = errors
      .flatMap((error) => Object.values(error.constraints ?? {}))
      .join('; ');
    throw new Error(`Invalid environment configuration: ${details}`);
  }

  return validated;
}
