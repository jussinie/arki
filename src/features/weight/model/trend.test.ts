import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { shiftLocalDate } from '../../../shared/date';
import { MAX_WEIGHT_GRAMS, MIN_WEIGHT_GRAMS, type WeightEntry } from './index';
import {
  DEFAULT_TREND_WINDOW_DAYS,
  computePeriodTrendChangeGrams,
  computeWeightTrend,
  filterTrendByWindow,
  formatWeightDeltaKg,
} from './trend';

const localDateArb = fc
  .tuple(
    fc.integer({ min: 2020, max: 2026 }),
    fc.integer({ min: 1, max: 12 }),
    fc.integer({ min: 1, max: 28 })
  )
  .map(
    ([year, month, day]) =>
      `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
  );

describe('computeWeightTrend', () => {
  it('averages sparse weigh-ins over a 7-day calendar window', () => {
    const points = computeWeightTrend([
      { localDate: '2026-12-01', weightGrams: 70000 },
      { localDate: '2026-12-05', weightGrams: 72000 },
      { localDate: '2026-12-10', weightGrams: 74000 },
    ]);

    expect(points).toEqual([
      {
        localDate: '2026-12-01',
        weightGrams: 70000,
        rollingAverageGrams: 70000,
        sampleCount: 1,
      },
      {
        localDate: '2026-12-05',
        weightGrams: 72000,
        rollingAverageGrams: 71000,
        sampleCount: 2,
      },
      {
        localDate: '2026-12-10',
        weightGrams: 74000,
        rollingAverageGrams: 73000,
        sampleCount: 2,
      },
    ]);
  });

  it('includes leap-year lookback across February into March', () => {
    const points = computeWeightTrend([
      { localDate: '2024-02-26', weightGrams: 70000 },
      { localDate: '2024-03-01', weightGrams: 72000 },
    ]);

    expect(points[1]).toEqual({
      localDate: '2024-03-01',
      weightGrams: 72000,
      rollingAverageGrams: 71000,
      sampleCount: 2,
    });
  });

  it('keeps the last duplicate local date and does not mutate input', () => {
    const entries: WeightEntry[] = [
      { localDate: '2026-12-05', weightGrams: 70000 },
      { localDate: '2026-12-01', weightGrams: 71000 },
      { localDate: '2026-12-05', weightGrams: 72000 },
    ];
    const snapshot = entries.map((entry) => ({ ...entry }));

    const points = computeWeightTrend(entries);

    expect(entries).toEqual(snapshot);
    expect(points.map((point) => point.localDate)).toEqual([
      '2026-12-01',
      '2026-12-05',
    ]);
    expect(points[1]?.weightGrams).toBe(72000);
  });

  it('rejects a non-positive or non-integer window', () => {
    for (const invalid of [0, -1, 1.5, NaN, Infinity, 0.9]) {
      expect(() => computeWeightTrend([], invalid)).toThrow(RangeError);
    }
  });

  it('emits one strictly ascending point per unique date without mutating input', () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.record({
            localDate: localDateArb,
            weightGrams: fc.integer({
              min: MIN_WEIGHT_GRAMS,
              max: MAX_WEIGHT_GRAMS,
            }),
          }),
          { maxLength: 20 }
        ),
        (entries) => {
          const snapshot = entries.map((entry) => ({ ...entry }));
          const points = computeWeightTrend(entries);
          expect(entries).toEqual(snapshot);
          const uniqueDates = [
            ...new Set(entries.map((entry) => entry.localDate)),
          ].sort();
          expect(points.map((point) => point.localDate)).toEqual(uniqueDates);
          for (let i = 1; i < points.length; i += 1) {
            expect(points[i]!.localDate > points[i - 1]!.localDate).toBe(true);
          }
        }
      )
    );
  });

  it('is invariant under input permutation of unique dates', () => {
    fc.assert(
      fc.property(
        fc.uniqueArray(
          fc.record({
            localDate: localDateArb,
            weightGrams: fc.integer({
              min: MIN_WEIGHT_GRAMS,
              max: MAX_WEIGHT_GRAMS,
            }),
          }),
          { minLength: 1, maxLength: 12, selector: (entry) => entry.localDate }
        ),
        fc.array(fc.nat(), { minLength: 1, maxLength: 8 }),
        (entries, shuffles) => {
          const expected = computeWeightTrend(entries);
          const shuffled = [...entries];
          for (const seed of shuffles) {
            const index = seed % shuffled.length;
            const [moved] = shuffled.splice(index, 1);
            if (moved) shuffled.push(moved);
          }
          expect(computeWeightTrend(shuffled)).toEqual(expected);
        }
      )
    );
  });

  it('keeps every rolling average inside the window min/max with at least one sample', () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.record({
            localDate: localDateArb,
            weightGrams: fc.integer({
              min: MIN_WEIGHT_GRAMS,
              max: MAX_WEIGHT_GRAMS,
            }),
          }),
          { minLength: 1, maxLength: 15 }
        ),
        (entries) => {
          const points = computeWeightTrend(entries);
          const unique = new Map<string, number>();
          for (const entry of entries) {
            unique.set(entry.localDate, entry.weightGrams);
          }
          const dates = [...unique.keys()].sort();
          for (const point of points) {
            const windowStart = shiftLocalDate(
              point.localDate,
              -(DEFAULT_TREND_WINDOW_DAYS - 1)
            );
            const windowWeights = dates
              .filter(
                (localDate) =>
                  localDate >= windowStart && localDate <= point.localDate
              )
              .map((localDate) => unique.get(localDate)!);
            expect(point.sampleCount).toBe(windowWeights.length);
            expect(point.sampleCount).toBeGreaterThanOrEqual(1);
            expect(point.rollingAverageGrams).toBeGreaterThanOrEqual(
              Math.min(...windowWeights)
            );
            expect(point.rollingAverageGrams).toBeLessThanOrEqual(
              Math.max(...windowWeights)
            );
          }
        }
      )
    );
  });

  it('returns the constant weight as the rolling average across arbitrary gaps', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: MIN_WEIGHT_GRAMS, max: MAX_WEIGHT_GRAMS }),
        fc.uniqueArray(localDateArb, { minLength: 1, maxLength: 10 }),
        (weightGrams, dates) => {
          const entries = dates.map((localDate) => ({
            localDate,
            weightGrams,
          }));
          for (const point of computeWeightTrend(entries)) {
            expect(point.rollingAverageGrams).toBe(weightGrams);
            expect(point.weightGrams).toBe(weightGrams);
          }
        }
      )
    );
  });
});

describe('filterTrendByWindow', () => {
  it('keeps precomputed 7-day averages at the start of a 30-day slice', () => {
    const points = computeWeightTrend([
      { localDate: '2026-11-15', weightGrams: 75000 },
      { localDate: '2026-11-17', weightGrams: 73000 },
      { localDate: '2026-12-16', weightGrams: 72000 },
    ]);
    const sliced = filterTrendByWindow(points, '2026-12-16', 30);

    expect(sliced.map((point) => point.localDate)).toEqual([
      '2026-11-17',
      '2026-12-16',
    ]);
    expect(sliced[0]).toEqual({
      localDate: '2026-11-17',
      weightGrams: 73000,
      rollingAverageGrams: 74000,
      sampleCount: 2,
    });
  });

  it('returns a shallow copy when the timeframe is all', () => {
    const points = computeWeightTrend([
      { localDate: '2026-12-01', weightGrams: 70000 },
    ]);
    const copied = filterTrendByWindow(points, '2026-12-16', 'all');
    expect(copied).toEqual(points);
    expect(copied).not.toBe(points);
  });
});

describe('computePeriodTrendChangeGrams', () => {
  it('returns null for fewer than two points', () => {
    expect(computePeriodTrendChangeGrams([])).toBeNull();
    expect(
      computePeriodTrendChangeGrams([
        {
          localDate: '2026-12-16',
          weightGrams: 72000,
          rollingAverageGrams: 72000,
          sampleCount: 1,
        },
      ])
    ).toBeNull();
  });

  it('subtracts the first rolling average from the last', () => {
    expect(
      computePeriodTrendChangeGrams([
        {
          localDate: '2026-12-01',
          weightGrams: 74000,
          rollingAverageGrams: 74000,
          sampleCount: 1,
        },
        {
          localDate: '2026-12-16',
          weightGrams: 72000,
          rollingAverageGrams: 73000,
          sampleCount: 2,
        },
      ])
    ).toBe(-1000);
  });
});

describe('formatWeightDeltaKg', () => {
  it('formats signed kilogram deltas to one decimal place', () => {
    expect(formatWeightDeltaKg(420)).toBe('+0.4 kg');
    expect(formatWeightDeltaKg(-840)).toBe('−0.8 kg');
    expect(formatWeightDeltaKg(30)).toBe('0.0 kg');
    expect(formatWeightDeltaKg(0)).toBe('0.0 kg');
    expect(formatWeightDeltaKg(-30)).toBe('0.0 kg');
  });
});
