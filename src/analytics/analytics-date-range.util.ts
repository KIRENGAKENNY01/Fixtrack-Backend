import { BadRequestException } from '@nestjs/common';

/**
 * Date windows accepted by every analytics endpoint.
 *
 * "Last 7 days" means the local calendar day 6 days ago up to now, so `today`
 * is always one of the days in the window and a daily chart has 7 bars. The
 * window is calculated in the requested timezone, which defaults to UTC.
 */
export const ANALYTICS_PERIODS = ['today', '7d', '30d', '90d', 'custom'] as const;

export type AnalyticsPeriod = (typeof ANALYTICS_PERIODS)[number];

export const TREND_INTERVALS = ['hour', 'day', 'week', 'month'] as const;

export type TrendInterval = (typeof TREND_INTERVALS)[number];

/** A longer chart needs a coarser interval, not thousands of bars. */
export const MAX_TREND_BUCKETS = 400;

export interface ResolvedDateRange {
  preset: AnalyticsPeriod;
  from: Date;
  to: Date;
  timeZone: string;
}

interface WallClock {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

const PRESET_SPAN_IN_DAYS: Record<Exclude<AnalyticsPeriod, 'custom'>, number> = {
  today: 1,
  '7d': 7,
  '30d': 30,
  '90d': 90,
};

const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/;
const MS_PER_DAY = 86_400_000;

// Intl formatters are expensive to build and only depend on the timezone.
const formatters = new Map<string, Intl.DateTimeFormat>();

function formatterFor(timeZone: string): Intl.DateTimeFormat {
  const cached = formatters.get(timeZone);

  if (cached) {
    return cached;
  }

  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hour12: false,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });

  formatters.set(timeZone, formatter);

  return formatter;
}

/**
 * Fails the request instead of silently reporting statistics in the wrong
 * timezone when a client sends a misspelled IANA name.
 */
export function assertTimeZone(timeZone: string): string {
  try {
    formatterFor(timeZone);
  } catch {
    throw new BadRequestException(
      `Unknown timezone "${timeZone}". Use an IANA name such as Europe/Paris, or UTC.`,
    );
  }

  return timeZone;
}

/** The wall-clock reading of an instant in `timeZone`. */
function wallClock(instant: Date, timeZone: string): WallClock {
  const parts = formatterFor(timeZone).formatToParts(instant);
  const read = (type: Intl.DateTimeFormatPartTypes): number =>
    Number(parts.find((part) => part.type === type)?.value ?? '0');

  return {
    year: read('year'),
    month: read('month'),
    day: read('day'),
    // Some ICU builds render midnight as 24 with hour12: false.
    hour: read('hour') % 24,
    minute: read('minute'),
    second: read('second'),
  };
}

/**
 * How far the wall clock in `timeZone` runs ahead of UTC at `instant`, in
 * milliseconds. Read at a single instant, so it already includes DST.
 */
function offsetMilliseconds(instant: Date, timeZone: string): number {
  const clock = wallClock(instant, timeZone);
  const wallClockAsUtc = Date.UTC(
    clock.year,
    clock.month - 1,
    clock.day,
    clock.hour,
    clock.minute,
    clock.second,
  );

  return wallClockAsUtc - Math.floor(instant.getTime() / 1000) * 1000;
}

/**
 * The instant at which a calendar day begins in `timeZone`.
 *
 * The offset is evaluated twice: once at the naive midnight and once at the
 * candidate. That second pass is what makes the result correct on the days a
 * daylight-saving rule changes, where local midnight has a different offset
 * from the instant the caller started at.
 */
function calendarDayStart(
  year: number,
  month: number,
  day: number,
  timeZone: string,
): Date {
  const midnightAsUtc = Date.UTC(year, month - 1, day);
  const candidate = new Date(
    midnightAsUtc - offsetMilliseconds(new Date(midnightAsUtc), timeZone),
  );
  const refined = new Date(
    midnightAsUtc - offsetMilliseconds(candidate, timeZone),
  );

  if (refined.getTime() === candidate.getTime()) {
    return candidate;
  }

  const clock = wallClock(refined, timeZone);
  const stillTheIntendedDay =
    clock.year === year && clock.month === month && clock.day === day;

  return stillTheIntendedDay ? refined : candidate;
}

function shiftCalendarDay(
  year: number,
  month: number,
  day: number,
  days: number,
): { year: number; month: number; day: number } {
  const shifted = new Date(Date.UTC(year, month - 1, day + days));

  return {
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth() + 1,
    day: shifted.getUTCDate(),
  };
}

/** The first instant of the local day containing `instant`. */
export function startOfDayInTimeZone(instant: Date, timeZone: string): Date {
  const clock = wallClock(instant, timeZone);

  return calendarDayStart(clock.year, clock.month, clock.day, timeZone);
}

function parseInstant(value: string): Date {
  const instant = new Date(value);

  if (Number.isNaN(instant.getTime())) {
    throw new BadRequestException(`"${value}" is not a valid ISO date`);
  }

  return instant;
}

/**
 * A bare date (`2026-11-01`) is read as a calendar day in the caller's
 * timezone, which is what a dashboard's date picker means. A full timestamp is
 * taken literally.
 */
function parseRangeStart(value: string, timeZone: string): Date {
  const dateOnly = DATE_ONLY.exec(value);

  if (!dateOnly) {
    return parseInstant(value);
  }

  return calendarDayStart(
    Number(dateOnly[1]),
    Number(dateOnly[2]),
    Number(dateOnly[3]),
    timeZone,
  );
}

/** A bare end date covers the whole day, so `from=to` returns that one day. */
function parseRangeEnd(value: string, timeZone: string): Date {
  const dateOnly = DATE_ONLY.exec(value);

  if (!dateOnly) {
    return parseInstant(value);
  }

  const nextDay = shiftCalendarDay(
    Number(dateOnly[1]),
    Number(dateOnly[2]),
    Number(dateOnly[3]),
    1,
  );

  return new Date(
    calendarDayStart(nextDay.year, nextDay.month, nextDay.day, timeZone).getTime() - 1,
  );
}

/**
 * Turns the query parameters into the inclusive `[from, to]` window every
 * aggregate is filtered by.
 *
 * With no `period`, `from`/`to` select a custom range, and neither means the
 * last 30 days. A complete `from`/`to` pair also wins over a preset, because
 * dashboards commonly keep a default period selected while the date picker
 * supplies the real window. A lone boundary is rejected: it cannot define a
 * range, and guessing the other end would silently show the wrong numbers.
 */
export function resolveDateRange(
  input: {
    period?: AnalyticsPeriod;
    from?: string;
    to?: string;
    timeZone?: string;
  },
  now: Date = new Date(),
): ResolvedDateRange {
  const timeZone = assertTimeZone(input.timeZone ?? 'UTC');
  const hasCustomBoundaries = Boolean(input.from || input.to);
  const hasBothBoundaries = Boolean(input.from && input.to);
  const preset: AnalyticsPeriod = hasBothBoundaries
    ? 'custom'
    : (input.period ?? (hasCustomBoundaries ? 'custom' : '30d'));

  if (preset === 'custom') {
    if (!input.from || !input.to) {
      throw new BadRequestException(
        'A custom range needs both "from" and "to" (ISO date or date-time)',
      );
    }

    const from = parseRangeStart(input.from, timeZone);
    const to = parseRangeEnd(input.to, timeZone);

    if (from.getTime() > to.getTime()) {
      throw new BadRequestException('"from" must be before "to"');
    }

    return { preset, from, to, timeZone };
  }

  if (hasCustomBoundaries) {
    throw new BadRequestException(
      '"from" and "to" must be sent together to define a custom range',
    );
  }

  const clock = wallClock(now, timeZone);
  const firstDay = shiftCalendarDay(
    clock.year,
    clock.month,
    clock.day,
    -(PRESET_SPAN_IN_DAYS[preset] - 1),
  );

  return {
    preset,
    from: calendarDayStart(firstDay.year, firstDay.month, firstDay.day, timeZone),
    to: now,
    timeZone,
  };
}

/**
 * Hourly for a window shorter than two days ("today"), daily for a quarter,
 * weekly for two years, monthly beyond that.
 */
export function resolveTrendInterval(
  range: ResolvedDateRange,
  requested?: TrendInterval,
): TrendInterval {
  if (requested) {
    return requested;
  }

  const spanInDays = (range.to.getTime() - range.from.getTime()) / MS_PER_DAY;

  if (spanInDays < 2) {
    return 'hour';
  }

  if (spanInDays <= 92) {
    return 'day';
  }

  return spanInDays <= 730 ? 'week' : 'month';
}

/** Monday for weeks and the 1st for months, matching `date_trunc` in SQL. */
function truncateWallClock(
  clock: WallClock,
  interval: TrendInterval,
): Date {
  const date = new Date(
    Date.UTC(clock.year, clock.month - 1, clock.day, interval === 'hour' ? clock.hour : 0),
  );

  if (interval === 'week') {
    const weekday = (date.getUTCDay() + 6) % 7;
    date.setUTCDate(date.getUTCDate() - weekday);
  } else if (interval === 'month') {
    date.setUTCDate(1);
  }

  return date;
}

function advance(date: Date, interval: TrendInterval): Date {
  const next = new Date(date.getTime());

  if (interval === 'hour') {
    next.setUTCHours(next.getUTCHours() + 1);
  } else if (interval === 'day') {
    next.setUTCDate(next.getUTCDate() + 1);
  } else if (interval === 'week') {
    next.setUTCDate(next.getUTCDate() + 7);
  } else {
    next.setUTCMonth(next.getUTCMonth() + 1);
  }

  return next;
}

/**
 * Every bucket label the range covers, in `YYYY-MM-DD` form, so a chart can be
 * drawn with continuous bars even where nothing happened. These labels are
 * local wall-clock dates, exactly what `to_char(date_trunc(...))` produces in
 * the trend queries, so the two always agree.
 */
export function trendBucketLabels(
  range: ResolvedDateRange,
  interval: TrendInterval,
  maximum: number = MAX_TREND_BUCKETS,
): string[] {
  const start = truncateWallClock(wallClock(range.from, range.timeZone), interval);
  const endClock = wallClock(range.to, range.timeZone);
  const end = Date.UTC(endClock.year, endClock.month - 1, endClock.day);
  const labels: string[] = [];

  const endTime =
    interval === 'hour'
      ? Date.UTC(
          endClock.year,
          endClock.month - 1,
          endClock.day,
          endClock.hour,
        )
      : end;

  for (
    let cursor = start;
    cursor.getTime() <= endTime;
    cursor = advance(cursor, interval)
  ) {
    labels.push(
      interval === 'hour'
        ? `${cursor.toISOString().slice(0, 10)}T${cursor.toISOString().slice(11, 13)}:00`
        : cursor.toISOString().slice(0, 10),
    );

    if (labels.length > maximum) {
      throw new BadRequestException(
        `This range needs more than ${maximum} ${interval} buckets. Choose a coarser interval.`,
      );
    }
  }

  return labels;
}
