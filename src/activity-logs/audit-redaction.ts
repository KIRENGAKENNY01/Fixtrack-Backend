/**
 * Field filtering and redaction for audit payloads.
 *
 * The audit trail is read by administrators, but it must never become a second
 * copy of the secrets the rest of the API works hard to keep out of responses.
 * Two rules apply:
 *
 * - Any key whose name looks like a credential is replaced by a marker, at any
 *   depth (`password`, `refreshToken`, `authorization`, `apiKey`, ...).
 * - Everything else is truncated and bounded, so one huge description or a
 *   deeply nested object cannot bloat a log row.
 *
 * The same function runs when a row is written and when it is read, so a row
 * written before a rule was added is still redacted on the way out.
 */

export const REDACTED_VALUE = '[REDACTED]';
export const TRUNCATED_VALUE = '[TRUNCATED]';

const MAX_DEPTH = 5;
const MAX_STRING_LENGTH = 2000;
const MAX_ARRAY_ITEMS = 50;
const MAX_OBJECT_KEYS = 50;

/**
 * `hash` is in the list because the only hashes this project stores are
 * credential hashes (bcrypt passwords, SHA-256 refresh tokens).
 */
const SENSITIVE_KEY_PATTERN =
  /(password|passwd|pwd|secret|token|jwt|authorization|cookie|api[-_]?key|access[-_]?key|private[-_]?key|credential|session[-_]?id|cvv|cvc|card[-_]?number|iban|ssn|national[-_]?id|otp|mfa|totp|salt|hash)/i;

export function isSensitiveAuditKey(key: string): boolean {
  return SENSITIVE_KEY_PATTERN.test(key);
}

function truncate(value: string): string {
  return value.length > MAX_STRING_LENGTH
    ? `${value.slice(0, MAX_STRING_LENGTH)}…`
    : value;
}

/** Converts one value into something JSON-safe, redacted and bounded. */
export function sanitizeAuditValue(value: unknown, depth = 0): unknown {
  if (value === null || value === undefined) {
    return null;
  }

  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value.toISOString();
  }

  switch (typeof value) {
    case 'string':
      return truncate(value);
    case 'number':
      return Number.isFinite(value) ? value : null;
    case 'boolean':
      return value;
    case 'bigint':
      return value.toString();
    case 'function':
    case 'symbol':
      return TRUNCATED_VALUE;
    default:
      break;
  }

  if (depth >= MAX_DEPTH) {
    return TRUNCATED_VALUE;
  }

  if (Array.isArray(value)) {
    return value
      .slice(0, MAX_ARRAY_ITEMS)
      .map((entry) => sanitizeAuditValue(entry, depth + 1));
  }

  if (typeof value === 'object') {
    const result: Record<string, unknown> = {};

    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      if (entry === undefined) {
        continue;
      }

      if (Object.keys(result).length >= MAX_OBJECT_KEYS) {
        result.truncated = true;
        break;
      }

      result[key] = isSensitiveAuditKey(key)
        ? REDACTED_VALUE
        : sanitizeAuditValue(entry, depth + 1);
    }

    return result;
  }

  return null;
}

/**
 * Sanitises a payload object. Returns null when there is nothing left to store,
 * so an empty `{}` never reaches the database.
 */
export function sanitizeAuditPayload(
  values: Record<string, unknown> | null | undefined,
): Record<string, unknown> | null {
  if (!values) {
    return null;
  }

  const sanitized = sanitizeAuditValue(values);

  if (!sanitized || typeof sanitized !== 'object' || Array.isArray(sanitized)) {
    return null;
  }

  return Object.keys(sanitized).length > 0
    ? (sanitized as Record<string, unknown>)
    : null;
}
