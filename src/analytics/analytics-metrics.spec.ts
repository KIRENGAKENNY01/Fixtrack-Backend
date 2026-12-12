import {
  calculateCompletionRate,
  calculateSharePercentage,
  emptyCounts,
  PENDING_WORK_ORDER_STATUSES,
  resolutionSeconds,
  roundSeconds,
  secondsToHours,
  sum,
} from './analytics-metrics.js';
import { WorkOrderStatus } from '../common/enums/work-order-status.enum.js';

describe('analytics metrics', () => {
  describe('calculateCompletionRate', () => {
    it('is completed over assigned, expressed as a percentage', () => {
      expect(calculateCompletionRate(18, 24)).toBe(75);
    });

    it('rounds to two decimals', () => {
      expect(calculateCompletionRate(1, 3)).toBe(33.33);
      expect(calculateCompletionRate(2, 3)).toBe(66.67);
    });

    it('reaches 100 when every assigned job is completed', () => {
      expect(calculateCompletionRate(5, 5)).toBe(100);
    });

    it('is 0 rather than NaN when nothing was assigned', () => {
      expect(calculateCompletionRate(0, 0)).toBe(0);
    });

    it('never counts a cancelled job as completed', () => {
      // Four assigned, all cancelled, none completed.
      expect(calculateCompletionRate(0, 4)).toBe(0);
    });
  });

  describe('calculateSharePercentage', () => {
    it('expresses a part of the total to two decimals', () => {
      expect(calculateSharePercentage(1, 3)).toBe(33.33);
      expect(calculateSharePercentage(3, 4)).toBe(75);
    });

    it('is 0 for an empty dataset', () => {
      expect(calculateSharePercentage(0, 0)).toBe(0);
    });
  });

  describe('resolutionSeconds', () => {
    it('measures startedAt to completedAt', () => {
      const startedAt = new Date('2026-11-01T08:00:00.000Z');
      const completedAt = new Date('2026-11-01T09:30:00.000Z');

      expect(resolutionSeconds(startedAt, completedAt)).toBe(5400);
    });

    it('ignores a job without both timestamps', () => {
      expect(resolutionSeconds(null, new Date())).toBeNull();
      expect(resolutionSeconds(new Date(), null)).toBeNull();
    });

    it('ignores a completion that happened before the start', () => {
      const startedAt = new Date('2026-11-01T09:30:00.000Z');
      const completedAt = new Date('2026-11-01T08:00:00.000Z');

      expect(resolutionSeconds(startedAt, completedAt)).toBeNull();
    });

    it('ignores a zero-length job', () => {
      const instant = new Date('2026-11-01T08:00:00.000Z');

      expect(resolutionSeconds(instant, instant)).toBeNull();
    });
  });

  describe('rounding helpers', () => {
    it('rounds seconds to whole numbers and keeps null', () => {
      expect(roundSeconds(5400.4)).toBe(5400);
      expect(roundSeconds(5400.6)).toBe(5401);
      expect(roundSeconds(null)).toBeNull();
    });

    it('converts seconds to hours with two decimals', () => {
      expect(secondsToHours(5400)).toBe(1.5);
      expect(secondsToHours(null)).toBeNull();
    });
  });

  describe('emptyCounts and sum', () => {
    it('zero-fills every value of an enum', () => {
      const counts = emptyCounts(Object.values(WorkOrderStatus));

      expect(Object.keys(counts)).toHaveLength(7);
      expect(counts[WorkOrderStatus.IN_PROGRESS]).toBe(0);
    });

    it('sums a list of counts', () => {
      expect(sum([1, 2, 3])).toBe(6);
      expect(sum([])).toBe(0);
    });

    it('treats ON_HOLD as neither pending nor in progress', () => {
      expect(PENDING_WORK_ORDER_STATUSES).not.toContain(WorkOrderStatus.ON_HOLD);
      expect(PENDING_WORK_ORDER_STATUSES).toEqual([
        WorkOrderStatus.PENDING,
        WorkOrderStatus.ASSIGNED,
      ]);
    });
  });
});
