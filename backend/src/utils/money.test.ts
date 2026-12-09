import { describe, expect, it } from 'vitest';
import {
  assertIntegerPaise,
  computeTotalFreightPaise,
  paiseToRupees,
  rupeesToPaise,
} from './money.js';

describe('paise integer money utilities', () => {
  it('converts between rupees and integer paise without floating-point drift', () => {
    expect(rupeesToPaise(850)).toBe(85000);
    expect(rupeesToPaise(19.99)).toBe(1999);
    expect(paiseToRupees(85000)).toBe(850);
    expect(paiseToRupees(1999)).toBe(19.99);
  });

  it('sums booking freight components in integer paise', () => {
    expect(computeTotalFreightPaise(85000, 15000, 2000)).toBe(102000);
    expect(computeTotalFreightPaise(85000)).toBe(85000);
  });

  it('rejects negative, fractional, or non-finite values', () => {
    expect(() => assertIntegerPaise(-1)).toThrow(RangeError);
    expect(() => assertIntegerPaise(10.5)).toThrow(RangeError);
    expect(() => rupeesToPaise(Number.NaN)).toThrow(RangeError);
  });
});
