import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import {
  MAX_WEIGHT_GRAMS,
  MIN_WEIGHT_GRAMS,
  WEIGHT_RANGE_MESSAGE,
  assertWeightGrams,
  formatWeightInputKg,
  formatWeightKg,
  parseWeightKgInput,
  weightEntryOnLocalDate,
} from './index';

describe('weightEntryOnLocalDate', () => {
  it('returns the entry for the requested local date and ignores other days', () => {
    const today = {
      localDate: '2026-12-16',
      weightGrams: 72400,
    };
    const yesterday = {
      localDate: '2026-12-15',
      weightGrams: 71800,
    };

    expect(weightEntryOnLocalDate([yesterday, today], '2026-12-16')).toEqual(
      today
    );
    expect(weightEntryOnLocalDate([yesterday, today], '2026-12-15')).toEqual(
      yesterday
    );
    expect(
      weightEntryOnLocalDate([yesterday, today], '2026-12-14')
    ).toBeUndefined();
  });

  it('returns undefined for an empty list', () => {
    expect(weightEntryOnLocalDate([], '2026-12-16')).toBeUndefined();
  });

  it('selects the matching local date without mutating the input list', () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.record({
            localDate: fc.constantFrom(
              '2026-12-14',
              '2026-12-15',
              '2026-12-16'
            ),
            weightGrams: fc.integer({
              min: MIN_WEIGHT_GRAMS,
              max: MAX_WEIGHT_GRAMS,
            }),
          })
        ),
        fc.constantFrom('2026-12-14', '2026-12-15', '2026-12-16'),
        (entries, localDate) => {
          const snapshot = entries.map((entry) => ({ ...entry }));
          const selected = weightEntryOnLocalDate(entries, localDate);
          expect(entries).toEqual(snapshot);
          expect(selected).toEqual(
            entries.find((entry) => entry.localDate === localDate)
          );
        }
      )
    );
  });
});

describe('parseWeightKgInput', () => {
  it('parses kilogram amounts inside 10 kg and 500 kg into grams', () => {
    expect(parseWeightKgInput('10')).toBe(10000);
    expect(parseWeightKgInput('10.0')).toBe(10000);
    expect(parseWeightKgInput('72.4')).toBe(72400);
    expect(parseWeightKgInput('72,4')).toBe(72400);
    expect(parseWeightKgInput(' 72.4 ')).toBe(72400);
    expect(parseWeightKgInput('72.45')).toBe(72450);
    expect(parseWeightKgInput('72,45')).toBe(72450);
    expect(parseWeightKgInput('500')).toBe(500000);
    expect(parseWeightKgInput('500.00')).toBe(500000);
    expect(parseWeightKgInput('010')).toBe(10000);
  });

  it('rejects blank, extra-precision, and out-of-range kilogram amounts', () => {
    for (const invalid of [
      '',
      '   ',
      '0',
      '9.9',
      '9,9',
      '500.1',
      '500,1',
      '72.123',
      'abc',
      '-1',
      '72 kg',
      '72.4.5',
      '.',
      '72.',
      '.4',
      'NaN',
      'Infinity',
      '1e2',
      '10.001',
    ]) {
      expect(() => parseWeightKgInput(invalid)).toThrow(WEIGHT_RANGE_MESSAGE);
    }
  });

  it('round-trips 1 and 2 decimal kilogram inputs through integer grams', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1000, max: 50000 }),
        fc.constantFrom('.', ','),
        (centigrams, separator) => {
          const grams = centigrams * 10;
          if (grams < MIN_WEIGHT_GRAMS || grams > MAX_WEIGHT_GRAMS) {
            return;
          }
          const kg = (grams / 1000).toFixed(grams % 100 === 0 ? 1 : 2);
          const raw = kg.replace('.', separator);
          expect(parseWeightKgInput(raw)).toBe(grams);
        }
      )
    );
  });
});

describe('assertWeightGrams', () => {
  it('accepts whole-gram weights at the 10000..500000 bounds', () => {
    expect(assertWeightGrams(MIN_WEIGHT_GRAMS)).toBe(MIN_WEIGHT_GRAMS);
    expect(assertWeightGrams(MAX_WEIGHT_GRAMS)).toBe(MAX_WEIGHT_GRAMS);
    expect(assertWeightGrams(72400)).toBe(72400);
  });

  it('rejects non-integers and values outside 10..500 kg', () => {
    for (const invalid of [
      9999,
      500001,
      72400.5,
      NaN,
      Infinity,
      -Infinity,
      0,
      -500,
    ]) {
      expect(() => assertWeightGrams(invalid)).toThrow(WEIGHT_RANGE_MESSAGE);
    }
  });
});

describe('formatWeightKg', () => {
  it('rounds stored grams to one decimal kilogram for display', () => {
    expect(formatWeightKg(72400)).toBe('72.4');
    expect(formatWeightKg(72450)).toBe('72.5');
    expect(formatWeightKg(72000)).toBe('72.0');
    expect(formatWeightKg(10000)).toBe('10.0');
    expect(formatWeightKg(500000)).toBe('500.0');
  });

  it('does not mutate stored grams when formatting for display', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: MIN_WEIGHT_GRAMS, max: MAX_WEIGHT_GRAMS }),
        (weightGrams) => {
          const stored = { weightGrams };
          const formatted = formatWeightKg(stored.weightGrams);
          expect(stored.weightGrams).toBe(weightGrams);
          expect(formatted).toMatch(/^\d+\.\d$/);
          expect(Number(formatted)).toBeCloseTo(weightGrams / 1000, 1);
        }
      )
    );
  });
});

describe('formatWeightInputKg', () => {
  it('keeps a second decimal only when it is non-zero', () => {
    expect(formatWeightInputKg(72450)).toBe('72.45');
    expect(formatWeightInputKg(72400)).toBe('72.4');
    expect(formatWeightInputKg(72000)).toBe('72.0');
    expect(formatWeightInputKg(10050)).toBe('10.05');
  });

  it('round-trips 0.01 kg precision through the input formatter', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: MIN_WEIGHT_GRAMS / 10, max: MAX_WEIGHT_GRAMS / 10 }),
        (centigrams) => {
          const grams = centigrams * 10;
          expect(parseWeightKgInput(formatWeightInputKg(grams))).toBe(grams);
        }
      )
    );
  });
});
