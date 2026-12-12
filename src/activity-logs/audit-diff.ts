/**
 * Field-level diffs for audit rows.
 *
 * Callers pass the tracked fields of the record before and after a change;
 * only the fields that actually differ are kept. Storing the whole row would
 * copy the entity into the audit table on every edit, which is both noisy and
 * a privacy liability.
 */

export interface AuditFieldDiff {
  previousValues: Record<string, unknown>;
  newValues: Record<string, unknown>;
  /** Names of the fields that changed, for filtering and display. */
  changedFields: string[];
}

function normalise(value: unknown): unknown {
  if (value === undefined) {
    return null;
  }

  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value.toISOString();
  }

  return value;
}

function isSameValue(left: unknown, right: unknown): boolean {
  const normalisedLeft = normalise(left);
  const normalisedRight = normalise(right);

  if (normalisedLeft === null || normalisedRight === null) {
    return normalisedLeft === normalisedRight;
  }

  if (typeof normalisedLeft !== 'object' || typeof normalisedRight !== 'object') {
    return Object.is(normalisedLeft, normalisedRight);
  }

  return JSON.stringify(normalisedLeft) === JSON.stringify(normalisedRight);
}

/**
 * Compares the tracked fields. Keys only present in `next` are treated as
 * newly set values; a key absent from both is ignored. Returns null when
 * nothing changed, so the caller can skip the audit row entirely.
 */
export function diffAuditFields(
  previous: Record<string, unknown>,
  next: Record<string, unknown>,
): AuditFieldDiff | null {
  const previousValues: Record<string, unknown> = {};
  const newValues: Record<string, unknown> = {};
  const changedFields: string[] = [];

  for (const key of Object.keys(next)) {
    if (isSameValue(previous[key], next[key])) {
      continue;
    }

    changedFields.push(key);
    previousValues[key] = normalise(previous[key]);
    newValues[key] = normalise(next[key]);
  }

  if (changedFields.length === 0) {
    return null;
  }

  return { previousValues, newValues, changedFields };
}
