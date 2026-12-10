// Copyright (c) Mapbox, Inc.
// Licensed under the MIT License.

// Date, a T (or a space), hours and minutes, then optional seconds with optional
// fractions, then an optional zone: Z, ±hh:mm, ±hhmm or ±hh.
const ISO_DATE_TIME =
  /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?(?:([Zz])|([+-])(\d{2})(?::?(\d{2}))?)?$/;

/**
 * Converts an ISO 8601 date-time to one of the forms the Directions and
 * Isochrone APIs accept, or returns undefined if it isn't a valid date-time.
 *
 * - With a zone: YYYY-MM-DDThh:mm:ssZ or YYYY-MM-DDThh:mm:ss±hh:mm. Missing
 *   seconds become :00, fractions of a second are dropped, and ±hhmm or ±hh
 *   becomes ±hh:mm.
 * - Without a zone: YYYY-MM-DDThh:mm, which the APIs read as local time at the
 *   start point, so the time is kept as given and only seconds are dropped.
 */
export const normalizeIsoDateTime = (dateTime: string): string | undefined => {
  const match = ISO_DATE_TIME.exec(dateTime.trim());
  if (!match) return undefined;
  const [, year, month, day, hours, minutes, seconds = '00'] = match;
  const [, , , , , , , zulu, sign, offsetHours, offsetMinutes = '00'] = match;

  const y = Number(year);
  const mo = Number(month);
  const d = Number(day);
  // Date.UTC rolls an impossible day over into the next month, so compare back.
  const date = new Date(Date.UTC(y, mo - 1, d));
  if (
    mo < 1 ||
    mo > 12 ||
    date.getUTCFullYear() !== y ||
    date.getUTCMonth() !== mo - 1 ||
    date.getUTCDate() !== d ||
    Number(hours) > 23 ||
    Number(minutes) > 59 ||
    Number(seconds) > 59 ||
    (sign !== undefined &&
      (Number(offsetHours) > 14 || Number(offsetMinutes) > 59))
  ) {
    return undefined;
  }

  const local = `${year}-${month}-${day}T${hours}:${minutes}`;
  if (zulu) return `${local}:${seconds}Z`;
  if (sign) return `${local}:${seconds}${sign}${offsetHours}:${offsetMinutes}`;
  return local;
};

/** The message for a depart_at or arrive_by the APIs can't take. */
export const invalidDateTimeMessage = (dateTime: string): string =>
  `Invalid date-time '${dateTime.slice(0, 40)}'. Use ISO 8601 with a time, ` +
  'such as 2026-07-20T09:30 (local time at the start), 2026-07-20T09:30:00Z or 2026-07-20T09:30:00+02:00.';

/**
 * The form of `dateTime` to send to the API: normalized when it is a valid
 * ISO 8601 date-time, unchanged otherwise (input validation rejects those).
 */
export const formatIsoDateTime = (dateTime: string): string =>
  normalizeIsoDateTime(dateTime) ?? dateTime;
