import { WorkOrderStatus } from '../common/enums/work-order-status.enum.js';

/**
 * Queued but not started. A job in one of these states is waiting for its
 * technician; ON_HOLD is excluded because it was started and is now blocked.
 */
export const PENDING_WORK_ORDER_STATUSES: readonly WorkOrderStatus[] = [
  WorkOrderStatus.PENDING,
  WorkOrderStatus.ASSIGNED,
];

/**
 * Completion Rate = (Completed Work Orders / Assigned Work Orders) × 100.
 *
 * "Assigned" is every work order a technician has ever been assigned,
 * whatever its current status, so a cancelled job stays in the denominator but
 * can never appear in the numerator. A technician with no work orders has no
 * rate at all; it is reported as 0 rather than NaN so a dashboard can render it.
 */
export function calculateCompletionRate(
  completed: number,
  assigned: number,
): number {
  if (assigned <= 0) {
    return 0;
  }

  return roundTo((completed / assigned) * 100);
}

/** Share of a total, for category and priority breakdowns. */
export function calculateSharePercentage(part: number, total: number): number {
  if (total <= 0) {
    return 0;
  }

  return roundTo((part / total) * 100);
}

/**
 * Resolution time of one job, in seconds, or null when the timestamps do not
 * describe real work: a job that was completed without being started, or one
 * whose clock ran backwards, contributes nothing to an average.
 */
export function resolutionSeconds(
  startedAt: Date | null,
  completedAt: Date | null,
): number | null {
  if (!startedAt || !completedAt) {
    return null;
  }

  const seconds = (completedAt.getTime() - startedAt.getTime()) / 1000;

  return seconds > 0 ? seconds : null;
}

/** Averages come out of SQL as floats; whole seconds keep the payload stable. */
export function roundSeconds(value: number | null): number | null {
  return value === null ? null : Math.round(value);
}

export function secondsToHours(value: number | null): number | null {
  return value === null ? null : roundTo(value / 3600);
}

export function roundTo(value: number, decimals = 2): number {
  const factor = 10 ** decimals;

  return Math.round((value + Number.EPSILON) * factor) / factor;
}

/** A zero-filled record with one entry per enum value. */
export function emptyCounts<T extends string>(
  values: readonly T[],
): Record<T, number> {
  return Object.fromEntries(values.map((value) => [value, 0])) as Record<
    T,
    number
  >;
}

export function sum(values: readonly number[]): number {
  return values.reduce((total, value) => total + value, 0);
}
