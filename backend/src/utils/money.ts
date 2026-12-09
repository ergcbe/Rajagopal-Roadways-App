/**
 * Converts a rupee amount into integer paise (BIGINT domain).
 */
export function rupeesToPaise(rupees: number): number {
  if (!Number.isFinite(rupees)) {
    throw new RangeError('Rupee amount must be a finite number.');
  }
  return Math.round(rupees * 100);
}

/**
 * Converts integer paise into rupees rounded to 2 decimal places for display/export.
 */
export function paiseToRupees(paise: number): number {
  assertIntegerPaise(paise, 'paise');
  return Number((paise / 100).toFixed(2));
}

/**
 * Asserts that a monetary value is a safe non-negative integer in paise.
 */
export function assertIntegerPaise(value: number, label = 'amountPaise'): number {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new RangeError(`${label} must be a non-negative integer in paise (received ${value}).`);
  }
  return value;
}

/**
 * Sums base freight, door delivery surcharge, and stationery fee in integer paise.
 */
export function computeTotalFreightPaise(
  baseFreightPaise: number,
  doorSurchargePaise = 0,
  stationeryPaise = 0
): number {
  return (
    assertIntegerPaise(baseFreightPaise, 'baseFreightPaise') +
    assertIntegerPaise(doorSurchargePaise, 'doorSurchargePaise') +
    assertIntegerPaise(stationeryPaise, 'stationeryPaise')
  );
}
