import {
  isSensitiveAuditKey,
  REDACTED_VALUE,
  sanitizeAuditPayload,
  sanitizeAuditValue,
  TRUNCATED_VALUE,
} from './audit-redaction.js';

describe('audit redaction', () => {
  it('recognises credential-shaped keys', () => {
    expect(isSensitiveAuditKey('password')).toBe(true);
    expect(isSensitiveAuditKey('passwordHash')).toBe(true);
    expect(isSensitiveAuditKey('refreshToken')).toBe(true);
    expect(isSensitiveAuditKey('tokenHash')).toBe(true);
    expect(isSensitiveAuditKey('authorization')).toBe(true);
    expect(isSensitiveAuditKey('apiKey')).toBe(true);
    expect(isSensitiveAuditKey('api_key')).toBe(true);
    expect(isSensitiveAuditKey('jwt')).toBe(true);
    expect(isSensitiveAuditKey('firstName')).toBe(false);
    expect(isSensitiveAuditKey('status')).toBe(false);
  });

  it('replaces a password with a marker and keeps the other fields', () => {
    const sanitized = sanitizeAuditPayload({
      firstName: 'Tia',
      password: 'Str0ng!Passw0rd',
    });

    expect(sanitized).toEqual({
      firstName: 'Tia',
      password: REDACTED_VALUE,
    });
  });

  it('redacts credentials at any depth', () => {
    const sanitized = sanitizeAuditPayload({
      account: {
        email: 'tia@fixtrack.test',
        session: { refreshToken: 'abc', note: 'rotated' },
      },
      sessions: [{ accessToken: 'xyz', ipAddress: '10.0.0.1' }],
    });

    expect(sanitized).toEqual({
      account: {
        email: 'tia@fixtrack.test',
        session: { refreshToken: REDACTED_VALUE, note: 'rotated' },
      },
      sessions: [{ accessToken: REDACTED_VALUE, ipAddress: '10.0.0.1' }],
    });
  });

  it('hides a whole object when its own key is credential-shaped', () => {
    const sanitized = sanitizeAuditPayload({
      credentials: { username: 'tia', secret: 'abc' },
    });

    expect(sanitized).toEqual({ credentials: REDACTED_VALUE });
  });

  it('never leaves a secret anywhere in the serialised payload', () => {
    const serialized = JSON.stringify(
      sanitizeAuditPayload({
        password: 'hunter2',
        nested: { authorization: 'Bearer abc.def.ghi' },
      }),
    );

    expect(serialized).not.toContain('hunter2');
    expect(serialized).not.toContain('Bearer abc.def.ghi');
  });

  it('truncates long strings so one field cannot bloat a row', () => {
    const sanitized = sanitizeAuditValue('a'.repeat(5000)) as string;

    expect(sanitized.length).toBe(2001);
    expect(sanitized.endsWith('…')).toBe(true);
  });

  it('caps long arrays', () => {
    const sanitized = sanitizeAuditValue(
      Array.from({ length: 120 }, (_, index) => index),
    ) as number[];

    expect(sanitized).toHaveLength(50);
  });

  it('stops descending at the depth limit', () => {
    const deep = { a: { b: { c: { d: { e: { f: 'too deep' } } } } } };

    expect(JSON.stringify(sanitizeAuditValue(deep))).toContain(TRUNCATED_VALUE);
  });

  it('stores dates as ISO strings and drops undefined values', () => {
    const sanitized = sanitizeAuditPayload({
      createdAt: new Date('2026-11-29T10:00:00.000Z'),
      missing: undefined,
    });

    expect(sanitized).toEqual({ createdAt: '2026-11-29T10:00:00.000Z' });
  });

  it('returns null when there is nothing to store', () => {
    expect(sanitizeAuditPayload(null)).toBeNull();
    expect(sanitizeAuditPayload(undefined)).toBeNull();
    expect(sanitizeAuditPayload({})).toBeNull();
    expect(sanitizeAuditPayload({ missing: undefined })).toBeNull();
  });
});
