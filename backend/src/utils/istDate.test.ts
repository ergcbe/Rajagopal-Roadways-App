import { describe, expect, it } from 'vitest';
import { getIstDateString, getIstIsoTimestamp } from './istDate.js';

describe('IST date utilities (00:00–23:59 Asia/Kolkata)', () => {
  it('resolves exact UTC midnight rollover in IST (+05:30)', () => {
    // 18:29:59 UTC === 23:59:59 IST same day
    const beforeMidnightIst = new Date('2026-12-09T18:29:59.000Z');
    // 18:30:01 UTC === 00:00:01 IST next day
    const afterMidnightIst = new Date('2026-12-09T18:30:01.000Z');

    expect(getIstDateString(beforeMidnightIst)).toBe('2026-12-09');
    expect(getIstDateString(afterMidnightIst)).toBe('2026-12-10');
  });

  it('formats full IST timestamp with +05:30 offset', () => {
    const dt = new Date('2026-12-09T07:30:15.000Z');
    expect(getIstIsoTimestamp(dt)).toBe('2026-12-09T13:00:15+05:30');
  });
});
