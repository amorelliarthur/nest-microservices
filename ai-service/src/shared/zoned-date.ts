// Calendar dates (YYYY-MM-DD) in an IANA time zone, using the Intl data bundled with Node

// Time zone of the users (AI_TIMEZONE), injected where local dates are needed
export const TIME_ZONE = Symbol('TIME_ZONE');

const DAY_MS = 24 * 60 * 60 * 1000;

interface WallClock {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

const partsFormatter = (timeZone: string) =>
  new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    era: 'short',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });

const wallClock = (instant: number, timeZone: string): WallClock => {
  const parts = Object.fromEntries(
    partsFormatter(timeZone)
      .formatToParts(new Date(instant))
      .map((part) => [part.type, part.value]),
  );
  const year = Number(parts.year);
  return {
    // Intl writes years before 1 as "1 BC", "2 BC"...: year 0 is 1 BC
    year: parts.era === 'BC' ? 1 - year : year,
    month: Number(parts.month),
    day: Number(parts.day),
    hour: Number(parts.hour),
    minute: Number(parts.minute),
    second: Number(parts.second),
  };
};

// Date.UTC maps years 0 to 99 to 1900-1999, so the year is set separately
const asUtc = (clock: WallClock): number => {
  const date = new Date(0);
  date.setUTCFullYear(clock.year, clock.month - 1, clock.day);
  date.setUTCHours(clock.hour, clock.minute, clock.second, 0);
  return date.getTime();
};

const pad = (value: number, length = 2) =>
  String(Math.abs(value)).padStart(length, '0');

// Midnight of the local day of that instant, read as if it were UTC
const localMidnightAsUtc = (instant: number, timeZone: string) =>
  asUtc({ ...wallClock(instant, timeZone), hour: 0, minute: 0, second: 0 });

// Local time minus UTC, in milliseconds, at that instant
const offsetAt = (instant: number, timeZone: string) =>
  asUtc(wallClock(instant, timeZone)) - Math.floor(instant / 1000) * 1000;

const parseDate = (date: string): number => {
  const midnight = Date.parse(`${date}T00:00:00.000Z`);
  if (Number.isNaN(midnight)) {
    throw new RangeError(`${date} is not a valid date`);
  }
  return midnight;
};

// First instant of the local day whose midnight, read as UTC, is midnightAsUtc
const startOfDay = (midnightAsUtc: number, timeZone: string): number => {
  // The offset may change during the day (daylight saving time): try the offset before and
  // after the change, and keep the earliest instant that already falls on that local date.
  // When midnight is skipped, the day starts at the first instant that exists
  const firstGuess = midnightAsUtc - offsetAt(midnightAsUtc, timeZone);
  const candidates = [
    firstGuess,
    midnightAsUtc - offsetAt(firstGuess, timeZone),
  ].filter(
    (instant) => localMidnightAsUtc(instant, timeZone) === midnightAsUtc,
  );
  if (candidates.length === 0) {
    const day = new Date(midnightAsUtc).toISOString().slice(0, 10);
    throw new RangeError(`${day} does not exist in the ${timeZone} time zone`);
  }
  return Math.min(...candidates);
};

export const localDate = (instant: Date, timeZone: string): string => {
  const { year, month, day } = wallClock(instant.getTime(), timeZone);
  return `${year < 0 ? '-' : ''}${pad(year, 4)}-${pad(month)}-${pad(day)}`;
};

// Local date and time with the offset, e.g. 2026-12-11T12:10:00-03:00
export const localDateTime = (instant: Date, timeZone: string): string => {
  const clock = wallClock(instant.getTime(), timeZone);
  const offsetMinutes = Math.round(
    offsetAt(instant.getTime(), timeZone) / 60_000,
  );
  const sign = offsetMinutes < 0 ? '-' : '+';
  const time = `${pad(clock.hour)}:${pad(clock.minute)}:${pad(clock.second)}`;
  const offset = `${sign}${pad(Math.trunc(offsetMinutes / 60))}:${pad(offsetMinutes % 60)}`;
  return `${localDate(instant, timeZone)}T${time}${offset}`;
};

// Both throw RangeError when the day does not exist in the time zone
export const startOfLocalDay = (date: string, timeZone: string): Date =>
  new Date(startOfDay(parseDate(date), timeZone));

export const endOfLocalDay = (date: string, timeZone: string): Date => {
  const midnight = parseDate(date);
  // Validates the day itself, then ends right before the next day that exists
  startOfDay(midnight, timeZone);
  try {
    return new Date(startOfDay(midnight + DAY_MS, timeZone) - 1);
  } catch {
    // The next day was skipped (a zone that moved across the date line)
    return new Date(startOfDay(midnight + 2 * DAY_MS, timeZone) - 1);
  }
};

export const isValidTimeZone = (timeZone: string): boolean => {
  if (!timeZone) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone });
    return true;
  } catch {
    return false;
  }
};
