import { validateEnvironment } from './env.validation.js';

const required = {
  DATABASE_URL: 'postgresql://postgres@127.0.0.1:5432/fixtrack',
  JWT_SECRET: 'a'.repeat(32),
  JWT_REFRESH_SECRET: 'b'.repeat(32),
};

describe('validateEnvironment', () => {
  it('applies defaults and converts numeric strings', () => {
    const env = validateEnvironment({
      ...required,
      PORT: '4000',
      BCRYPT_SALT_ROUNDS: '10',
    });

    expect(env.PORT).toBe(4000);
    expect(env.BCRYPT_SALT_ROUNDS).toBe(10);
    expect(env.JWT_ACCESS_TOKEN_EXPIRATION).toBe('15m');
    expect(env.JWT_REFRESH_TOKEN_EXPIRATION).toBe('7d');
    expect(env.NODE_ENV).toBe('development');
    expect(env.NOTIFICATIONS_WORKER_ENABLED).toBe(true);
    expect(env.NOTIFICATIONS_WORKER_CONCURRENCY).toBe(5);
  });

  it('builds a TLS Redis URL from split Upstash TCP settings', () => {
    const env = validateEnvironment({
      ...required,
      REDIS_HOST: 'example.upstash.io',
      REDIS_PORT: '6380',
      REDIS_USERNAME: 'default',
      REDIS_PASSWORD: 'p@ss:word',
      REDIS_TLS: 'true',
    });

    expect(env.REDIS_URL).toBe('rediss://default:p%40ss%3Aword@example.upstash.io:6380');
  });

  it('rejects partial split Redis configuration without a host', () => {
    expect(() => validateEnvironment({ ...required, REDIS_PASSWORD: 'secret' })).toThrow(
      /REDIS_HOST is required/,
    );
  });

  it('stops startup when a required secret is missing', () => {
    expect(() => validateEnvironment({ ...required, JWT_SECRET: '' })).toThrow(
      /JWT_SECRET/,
    );
  });

  it('rejects a JWT secret shorter than 32 characters', () => {
    expect(() =>
      validateEnvironment({ ...required, JWT_SECRET: 'too-short' }),
    ).toThrow(/at least 32 characters/);
  });

  it('rejects a malformed duration', () => {
    expect(() =>
      validateEnvironment({ ...required, JWT_ACCESS_TOKEN_EXPIRATION: '15 minutes' }),
    ).toThrow(/JWT_ACCESS_TOKEN_EXPIRATION/);
  });
});
