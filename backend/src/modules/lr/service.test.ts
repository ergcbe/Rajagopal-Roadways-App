import { describe, expect, it } from 'vitest';
import {
  assertValidBookRange,
  determineOpeningContinuation,
  expandAndValidateCutoverRanges,
  isProtectedUncertainLr,
  LrDomainError,
  validateInterveningDispositions,
} from './service.js';

describe('Stage 5B.2-D4 LR Book Validation & Cutover Unit Rules', () => {
  it('supports 6-digit physical ranges like 100081 without inferring boundaries', () => {
    expect(assertValidBookRange(100001, 100500, 100081)).toBe(100081);
    expect(assertValidBookRange(40001, 45000)).toBe(40001);

    expect(() => assertValidBookRange(100500, 100001)).toThrow(LrDomainError);
    expect(() => assertValidBookRange(100001, 100500, 100000)).toThrow(LrDomainError);
    expect(() => assertValidBookRange(100001, 100500, 100501)).toThrow(LrDomainError);
  });

  it('explicitly protects CBE-40895 as uncertain until physical reconciliation', () => {
    expect(isProtectedUncertainLr('CBE', 40895)).toBe(true);
    expect(isProtectedUncertainLr(' cbe ', 40895)).toBe(true);
    expect(isProtectedUncertainLr('CBE', 100081)).toBe(false);
  });

  it('requires complete, explicit cutover dispositions without silently marking earlier leaves unused', () => {
    expect(expandAndValidateCutoverRanges(100001, 100001, [])).toEqual([]);

    expect(() =>
      expandAndValidateCutoverRanges(100075, 100081, [
        {
          fromNumber: 100075,
          toNumber: 100078,
          disposition: 'physically_issued_pre_cutover',
          reason: 'Verified physical carbon copies 100075-100078',
        },
        // Missing 100079 and 100080!
      ])
    ).toThrow(/Missing explicit/);

    const expanded = expandAndValidateCutoverRanges(100078, 100081, [
      {
        fromNumber: 100078,
        toNumber: 100079,
        disposition: 'physically_issued_pre_cutover',
        reason: 'Verified physical book issued before cutover',
      },
      {
        fromNumber: 100080,
        toNumber: 100080,
        disposition: 'spoiled_leaf',
        reason: 'Carbon copy torn at staple margin on counter',
      },
    ]);

    expect(expanded.map((e) => ({ lrNumber: e.lrNumber, eventType: e.eventType }))).toEqual([
      { lrNumber: 100078, eventType: 'issued' },
      { lrNumber: 100079, eventType: 'issued' },
      { lrNumber: 100080, eventType: 'spoiled_leaf' },
    ]);
  });

  it('enforces forward-only sequence corrections with exact 1-to-1 intervening dispositions', () => {
    expect(() => validateInterveningDispositions(100085, 100084, [])).toThrow(
      /must move forward only/
    );

    expect(() =>
      validateInterveningDispositions(100081, 100084, [
        {
          lrNumber: 100081,
          disposition: 'skipped_leaf',
          reason: 'Leaf skipped due to binding defect',
        },
        {
          lrNumber: 100083, // missing 100082!
          disposition: 'spoiled_leaf',
          reason: 'Leaf stained during monsoon loading',
        },
      ])
    ).toThrow(/Expected 3 explicit dispositions/);

    const valid = validateInterveningDispositions(100081, 100083, [
      {
        lrNumber: 100082,
        disposition: 'spoiled_leaf',
        reason: 'Ink smudge damaged carbon sheet completely',
      },
      {
        lrNumber: 100081,
        disposition: 'unused_leaf_cancelled',
        reason: 'Cancelled unused sheet prior to new shift',
      },
    ]);
    expect(valid.map((v) => v.lrNumber)).toEqual([100081, 100082]);
  });

  it('determines daily opening continuation mode accurately', () => {
    expect(
      determineOpeningContinuation({
        priorOpening: null,
        activeBookId: 'book-1',
        currentNextNumber: 100081,
      })
    ).toEqual({
      continuationMode: 'initial_opening',
      previousClosingLr: null,
      openingLrNumber: 100081,
    });

    expect(
      determineOpeningContinuation({
        priorOpening: { lrBookId: 'book-1', lastNumberOnShift: 100080 },
        activeBookId: 'book-1',
        currentNextNumber: 100095,
      })
    ).toEqual({
      continuationMode: 'auto_continued',
      previousClosingLr: 100094,
      openingLrNumber: 100095,
    });

    expect(
      determineOpeningContinuation({
        priorOpening: { lrBookId: 'book-1', lastNumberOnShift: 100500 },
        activeBookId: 'book-2',
        currentNextNumber: 100501,
      })
    ).toEqual({
      continuationMode: 'manual_book_switch',
      previousClosingLr: 100500,
      openingLrNumber: 100501,
    });
  });
});
