// Copyright (c) Mapbox, Inc.
// Licensed under the MIT License.

import { describe, it, expect } from 'vitest';
import {
  formatIsoDateTime,
  invalidDateTimeMessage,
  normalizeIsoDateTime
} from '../../src/utils/dateUtils.js';

describe('formatIsoDateTime', () => {
  it('converts YYYY-MM-DDThh:mm:ss to YYYY-MM-DDThh:mm by removing seconds', () => {
    const input = '2025-06-05T10:30:45';
    const expected = '2025-06-05T10:30';

    expect(formatIsoDateTime(input)).toBe(expected);
  });

  it('leaves YYYY-MM-DDThh:mm:ssZ format unchanged', () => {
    const input = '2025-06-05T10:30:45Z';

    expect(formatIsoDateTime(input)).toBe(input);
  });

  it('leaves YYYY-MM-DDThh:mm:ss±hh:mm format unchanged', () => {
    const input = '2025-06-05T10:30:45+02:00';

    expect(formatIsoDateTime(input)).toBe(input);
  });

  it('leaves YYYY-MM-DDThh:mm format unchanged', () => {
    const input = '2025-06-05T10:30';

    expect(formatIsoDateTime(input)).toBe(input);
  });

  it('handles edge cases with zeros in seconds', () => {
    const input = '2025-06-05T10:30:00';
    const expected = '2025-06-05T10:30';

    expect(formatIsoDateTime(input)).toBe(expected);
  });
});

describe('normalizeIsoDateTime', () => {
  it.each([
    // Already in a form the API takes
    ['2025-06-05T10:30', '2025-06-05T10:30'],
    ['2025-06-05T10:30:45Z', '2025-06-05T10:30:45Z'],
    ['2025-06-05T10:30:45+02:00', '2025-06-05T10:30:45+02:00'],
    // Seconds without a zone are dropped: local time keeps minutes only
    ['2025-06-05T10:30:45', '2025-06-05T10:30'],
    ['2025-06-05T10:30:45.123', '2025-06-05T10:30'],
    // Fractions of a second are dropped
    ['2025-06-05T10:30:45.000Z', '2025-06-05T10:30:45Z'],
    ['2025-06-05T10:30:45.5-05:00', '2025-06-05T10:30:45-05:00'],
    // A zone without seconds gets :00
    ['2025-06-05T10:30Z', '2025-06-05T10:30:00Z'],
    ['2025-06-05T10:30+01:00', '2025-06-05T10:30:00+01:00'],
    // Offsets without a colon, or hours only
    ['2025-06-05T10:30:00+0200', '2025-06-05T10:30:00+02:00'],
    ['2025-06-05T10:30:00-05', '2025-06-05T10:30:00-05:00'],
    // A space for the T, a lowercase z, surrounding whitespace
    ['2025-06-05 10:30:00', '2025-06-05T10:30'],
    ['2025-06-05T10:30:00z', '2025-06-05T10:30:00Z'],
    [' 2025-06-05T10:30 ', '2025-06-05T10:30'],
    // Leap day
    ['2024-02-29T08:00', '2024-02-29T08:00']
  ])('normalizes %s to %s', (input, expected) => {
    expect(normalizeIsoDateTime(input)).toBe(expected);
  });

  it.each([
    '2025/06/05 10:30:00',
    '25-6-5T10:30:00Z',
    '2025-06-05T10:30:00ZZ',
    '2025-06-05',
    '10:30:00',
    'tomorrow at 9',
    '2025-13-05T10:30:00Z',
    '2025-06-31T10:30',
    '2025-02-29T10:30',
    '2025-06-05T24:30',
    '2025-06-05T10:60',
    '2025-06-05T10:30:60Z',
    '2025-06-05T10:30:00+15:00'
  ])('rejects %s', (input) => {
    expect(normalizeIsoDateTime(input)).toBeUndefined();
  });
});

describe('invalidDateTimeMessage', () => {
  it('echoes the value, cut to 40 characters, and gives examples', () => {
    expect(invalidDateTimeMessage('next tuesday')).toContain("'next tuesday'");
    expect(invalidDateTimeMessage('x'.repeat(100))).toContain(
      `'${'x'.repeat(40)}'`
    );
    expect(invalidDateTimeMessage('x')).toContain('2026-07-20T09:30:00Z');
  });
});
