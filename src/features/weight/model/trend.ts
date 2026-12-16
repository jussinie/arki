import { shiftLocalDate } from '../../../shared/date';
import type { WeightEntry } from './index';

export const DEFAULT_TREND_WINDOW_DAYS = 7;

export type WeightTrendPoint = {
  localDate: string;
  weightGrams: number;
  rollingAverageGrams: number;
  sampleCount: number;
};

function assertPositiveSafeInteger(value: number, label: string): number {
  if (!Number.isSafeInteger(value) || value < 1) {
    throw new RangeError(`Expected ${label} to be a safe integer >= 1`);
  }
  return value;
}

function uniqueEntriesByLocalDate(
  entries: readonly WeightEntry[]
): WeightEntry[] {
  const byDate = new Map<string, WeightEntry>();
  for (const entry of entries) {
    byDate.set(entry.localDate, entry);
  }
  return [...byDate.values()].sort((a, b) =>
    a.localDate.localeCompare(b.localDate)
  );
}

export function computeWeightTrend(
  entries: readonly WeightEntry[],
  windowDays = DEFAULT_TREND_WINDOW_DAYS
): WeightTrendPoint[] {
  const days = assertPositiveSafeInteger(windowDays, 'windowDays');
  const unique = uniqueEntriesByLocalDate(entries);
  const lookback = days - 1;

  return unique.map((entry, index) => {
    const windowStart = shiftLocalDate(entry.localDate, -lookback);
    let sum = 0;
    let sampleCount = 0;
    for (let i = 0; i <= index; i += 1) {
      const candidate = unique[i];
      if (
        candidate &&
        candidate.localDate >= windowStart &&
        candidate.localDate <= entry.localDate
      ) {
        sum += candidate.weightGrams;
        sampleCount += 1;
      }
    }
    return {
      localDate: entry.localDate,
      weightGrams: entry.weightGrams,
      rollingAverageGrams: Math.round(sum / sampleCount),
      sampleCount,
    };
  });
}

export function filterTrendByWindow(
  points: readonly WeightTrendPoint[],
  referenceLocalDate: string,
  days: number | 'all'
): WeightTrendPoint[] {
  if (days === 'all') {
    return [...points];
  }
  const windowDays = assertPositiveSafeInteger(days, 'days');
  const windowStart = shiftLocalDate(referenceLocalDate, -(windowDays - 1));
  return points.filter(
    (point) =>
      point.localDate >= windowStart && point.localDate <= referenceLocalDate
  );
}

export function computePeriodTrendChangeGrams(
  points: readonly WeightTrendPoint[]
): number | null {
  if (points.length < 2) {
    return null;
  }
  const first = points[0];
  const last = points[points.length - 1];
  if (!first || !last) {
    return null;
  }
  return last.rollingAverageGrams - first.rollingAverageGrams;
}

export function formatWeightDeltaKg(deltaGrams: number): string {
  const kg = Math.round(deltaGrams / 100) / 10;
  if (kg === 0) {
    return '0.0 kg';
  }
  if (kg > 0) {
    return `+${kg.toFixed(1)} kg`;
  }
  return `\u2212${Math.abs(kg).toFixed(1)} kg`;
}
