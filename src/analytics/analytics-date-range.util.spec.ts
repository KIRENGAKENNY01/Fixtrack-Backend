import { BadRequestException } from '@nestjs/common';
import {
  assertTimeZone,
  MAX_TREND_BUCKETS,
  resolveDateRange,
  resolveTrendInterval,
  startOfDayInTimeZone,
  trendBucketLabels,
  type ResolvedDateRange,
} from './analytics-date-range.util.js';

const NOW = new Date('2026-11-28T14:05:00.000Z');

describe('analytics date ranges', () => {
  describe('resolveDateRange', () => {
    it('defaults to the last 30 days, including today', () => {
      const range = resolveDateRange({}, NOW);

      expect(range.preset).toBe('30d');
      expect(range.from.toISOString()).toBe('2026-10-30T00:00:00.000Z');
      expect(range.to).toEqual(NOW);
      expect(range.timeZone).toBe('UTC');
    });

    it('starts today at UTC midnight for the today preset', () => {
      const range = resolveDateRange({ period: 'today' }, NOW);

      expect(range.from.toISOString()).toBe('2026-11-28T00:00:00.000Z');
    });

    it('counts the 7 day window as today plus the six days before it', () => {
      const range = resolveDateRange({ period: '7d' }, NOW);

      expect(range.from.toISOString()).toBe('2026-11-22T00:00:00.000Z');
    });

    it('covers 90 days for the 90d preset', () => {
      const range = resolveDateRange({ period: '90d' }, NOW);

      expect(range.from.toISOString()).toBe('2026-08-31T00:00:00.000Z');
    });

    it('reads bare custom dates as whole local days', () => {
      const range = resolveDateRange(
        { period: 'custom', from: '2026-11-01', to: '2026-11-03' },
        NOW,
      );

      expect(range.from.toISOString()).toBe('2026-11-01T00:00:00.000Z');
      expect(range.to.toISOString()).toBe('2026-11-03T23:59:59.999Z');
    });

    it('treats from/to without a period as a custom range', () => {
      const range = resolveDateRange({ from: '2026-11-01', to: '2026-11-02' }, NOW);

      expect(range.preset).toBe('custom');
    });

    it('takes a full timestamp literally', () => {
      const range = resolveDateRange(
        {
          period: 'custom',
          from: '2026-11-01T06:30:00.000Z',
          to: '2026-11-02T06:30:00.000Z',
        },
        NOW,
      );

      expect(range.from.toISOString()).toBe('2026-11-01T06:30:00.000Z');
      expect(range.to.toISOString()).toBe('2026-11-02T06:30:00.000Z');
    });

    it('rejects a range that ends before it starts', () => {
      expect(() =>
        resolveDateRange(
          { period: 'custom', from: '2026-11-10', to: '2026-11-01' },
          NOW,
        ),
      ).toThrow(BadRequestException);
    });

    it('rejects a custom range with a missing boundary', () => {
      expect(() =>
        resolveDateRange({ period: 'custom', from: '2026-11-01' }, NOW),
      ).toThrow(BadRequestException);
    });

    it('treats from/to as custom even when a preset is also sent', () => {
      const range = resolveDateRange(
        { period: '7d', from: '2026-11-01', to: '2026-11-03' },
        NOW,
      );

      expect(range.preset).toBe('custom');
      expect(range.from.toISOString()).toBe('2026-11-01T00:00:00.000Z');
      expect(range.to.toISOString()).toBe('2026-11-03T23:59:59.999Z');
    });

    it('rejects a lone boundary even when a preset is sent', () => {
      expect(() =>
        resolveDateRange({ period: '7d', from: '2026-11-01' }, NOW),
      ).toThrow(BadRequestException);
    });

    it('rejects an unknown timezone', () => {
      expect(() => resolveDateRange({ timeZone: 'Mars/Olympus' }, NOW)).toThrow(
        BadRequestException,
      );
    });
  });

  describe('timezone boundaries', () => {
    it('uses the local day, not the UTC day', () => {
      // 05:00 UTC on the 28th is still 21:00 on the 27th in Los Angeles.
      const range = resolveDateRange(
        { period: 'today', timeZone: 'America/Los_Angeles' },
        new Date('2026-11-28T05:00:00.000Z'),
      );

      expect(range.from.toISOString()).toBe('2026-11-27T08:00:00.000Z');
    });

    it('handles a timezone ahead of UTC', () => {
      // 20:00 UTC is already the 29th in Tokyo.
      const range = resolveDateRange(
        { period: 'today', timeZone: 'Asia/Tokyo' },
        new Date('2026-11-28T20:00:00.000Z'),
      );

      expect(range.from.toISOString()).toBe('2026-11-28T15:00:00.000Z');
    });

    it('finds the start of a local day for an arbitrary instant', () => {
      expect(
        startOfDayInTimeZone(NOW, 'Europe/Paris').toISOString(),
      ).toBe('2026-11-27T23:00:00.000Z');
    });

    it('accepts UTC and rejects a nonsense name', () => {
      expect(assertTimeZone('UTC')).toBe('UTC');
      expect(() => assertTimeZone('Not/AZone')).toThrow(BadRequestException);
    });
  });

  describe('trend buckets', () => {
    const range = (from: string, to: string): ResolvedDateRange => ({
      preset: 'custom',
      from: new Date(from),
      to: new Date(to),
      timeZone: 'UTC',
    });

    it('emits one label per day', () => {
      expect(
        trendBucketLabels(range('2026-11-01T00:00:00Z', '2026-11-03T10:00:00Z'), 'day'),
      ).toEqual(['2026-11-01', '2026-11-02', '2026-11-03']);
    });

    it('labels a week by its Monday', () => {
      // 2026-11-04 is a Wednesday.
      expect(
        trendBucketLabels(range('2026-11-04T00:00:00Z', '2026-11-10T00:00:00Z'), 'week'),
      ).toEqual(['2026-11-02', '2026-11-09']);
    });

    it('labels a month by its first day', () => {
      expect(
        trendBucketLabels(range('2026-11-15T00:00:00Z', '2027-01-05T00:00:00Z'), 'month'),
      ).toEqual(['2026-11-01', '2026-12-01', '2027-01-01']);
    });

    it('refuses to build an unbounded number of buckets', () => {
      expect(() =>
        trendBucketLabels(range('2020-01-01T00:00:00Z', '2026-01-01T00:00:00Z'), 'day'),
      ).toThrow(BadRequestException);
    });

    it('keeps the cap configurable', () => {
      expect(() =>
        trendBucketLabels(
          range('2026-11-01T00:00:00Z', '2026-11-10T00:00:00Z'),
          'day',
          3,
        ),
      ).toThrow(new RegExp(`more than 3 day buckets`));
      expect(MAX_TREND_BUCKETS).toBe(400);
    });
  });

  describe('resolveTrendInterval', () => {
    it('defaults to day for a quarter, week for two years, month beyond', () => {
      const range: ResolvedDateRange = {
        preset: 'custom',
        from: new Date('2026-01-01T00:00:00Z'),
        to: new Date('2026-03-01T00:00:00Z'),
        timeZone: 'UTC',
      };

      expect(resolveTrendInterval(range)).toBe('day');
      expect(
        resolveTrendInterval({
          ...range,
          to: new Date('2027-06-01T00:00:00Z'),
        }),
      ).toBe('week');
      expect(
        resolveTrendInterval({
          ...range,
          to: new Date('2029-06-01T00:00:00Z'),
        }),
      ).toBe('month');
    });

    it('honours an explicit interval', () => {
      const range: ResolvedDateRange = {
        preset: '7d',
        from: new Date('2026-11-22T00:00:00Z'),
        to: NOW,
        timeZone: 'UTC',
      };

      expect(resolveTrendInterval(range, 'month')).toBe('month');
    });
  });
});
