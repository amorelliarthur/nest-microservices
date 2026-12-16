import {
  endOfLocalDay,
  isValidTimeZone,
  localDate,
  localDateTime,
  startOfLocalDay,
} from './zoned-date';

const SAO_PAULO = 'America/Sao_Paulo';

describe('zoned dates', () => {
  describe('localDate', () => {
    // The case of issue #15: 22h on the last day of the month in Brasília is already the next month in UTC
    it('keeps 22h of October 31 in Brasília in October', () => {
      expect(localDate(new Date('2026-11-01T01:00:00Z'), SAO_PAULO)).toBe(
        '2026-10-31',
      );
    });

    it('moves to the next day at local midnight', () => {
      expect(localDate(new Date('2026-11-01T03:00:00Z'), SAO_PAULO)).toBe(
        '2026-11-01',
      );
    });

    it('works with UTC', () => {
      expect(localDate(new Date('2026-11-01T01:00:00Z'), 'UTC')).toBe(
        '2026-11-01',
      );
    });
  });

  describe('startOfLocalDay and endOfLocalDay', () => {
    it('cover the whole local day', () => {
      expect(startOfLocalDay('2026-10-31', SAO_PAULO)).toEqual(
        new Date('2026-10-31T03:00:00.000Z'),
      );
      expect(endOfLocalDay('2026-10-31', SAO_PAULO)).toEqual(
        new Date('2026-11-01T02:59:59.999Z'),
      );
    });

    it('follow daylight saving time changes', () => {
      // New York moves from -05:00 to -04:00 on 2026-03-08 at 02:00
      expect(startOfLocalDay('2026-03-08', 'America/New_York')).toEqual(
        new Date('2026-03-08T05:00:00.000Z'),
      );
      expect(endOfLocalDay('2026-03-08', 'America/New_York')).toEqual(
        new Date('2026-03-09T03:59:59.999Z'),
      );
    });

    it('start at the first existing instant when midnight is skipped', () => {
      // Brazil's DST once started at midnight: 2018-11-04 began at 01:00 (-02:00)
      expect(startOfLocalDay('2018-11-04', SAO_PAULO)).toEqual(
        new Date('2018-11-04T03:00:00.000Z'),
      );
      expect(endOfLocalDay('2018-11-03', SAO_PAULO)).toEqual(
        new Date('2018-11-04T02:59:59.999Z'),
      );
    });
  });

  // The model may use far dates to mean "since ever"
  describe('years far from now', () => {
    it('keep four digits in the local date', () => {
      expect(localDate(new Date('0001-01-01T12:00:00Z'), 'UTC')).toBe(
        '0001-01-01',
      );
    });

    it('cover the first and the last day accepted as YYYY-MM-DD', () => {
      expect(startOfLocalDay('0001-01-01', 'UTC')).toEqual(
        new Date('0001-01-01T00:00:00.000Z'),
      );
      expect(endOfLocalDay('9999-12-31', SAO_PAULO)).toEqual(
        new Date('+010000-01-01T02:59:59.999Z'),
      );
    });
  });

  it('refuses a day that does not exist in the time zone', () => {
    // Samoa skipped December 30, 2011 when it moved across the date line
    expect(() => startOfLocalDay('2011-12-30', 'Pacific/Apia')).toThrow(
      RangeError,
    );
    expect(() => endOfLocalDay('2011-12-29', 'Pacific/Apia')).not.toThrow();
  });

  describe('localDateTime', () => {
    it.each([
      [SAO_PAULO, '2026-12-11T12:10:00-03:00'],
      ['Asia/Kolkata', '2026-12-11T20:40:00+05:30'],
      ['UTC', '2026-12-11T15:10:00+00:00'],
    ])('writes the local time with the offset in %s', (zone, expected) => {
      expect(localDateTime(new Date('2026-12-11T15:10:00Z'), zone)).toBe(
        expected,
      );
    });
  });

  describe('isValidTimeZone', () => {
    it.each([SAO_PAULO, 'UTC', 'America/New_York'])('accepts %s', (zone) => {
      expect(isValidTimeZone(zone)).toBe(true);
    });

    it.each(['', 'Mars/Olympus', 'GMT-3x'])('refuses "%s"', (zone) => {
      expect(isValidTimeZone(zone)).toBe(false);
    });
  });
});
