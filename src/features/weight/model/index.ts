import { z } from 'zod';

export type WeightEntry = {
  localDate: string;
  weightGrams: number;
};

export const MIN_WEIGHT_GRAMS = 10000;
export const MAX_WEIGHT_GRAMS = 500000;
export const WEIGHT_RANGE_MESSAGE = 'Enter a weight between 10 and 500 kg';

const weightGramsSchema = z
  .number()
  .int()
  .min(MIN_WEIGHT_GRAMS)
  .max(MAX_WEIGHT_GRAMS);

const weightKgInputSchema = z
  .string()
  .trim()
  .regex(/^\d+([.,]\d{1,2})?$/)
  .transform((value) => value.replace(',', '.'))
  .transform((value) => Math.round(Number(value) * 1000))
  .pipe(weightGramsSchema);

export function assertWeightGrams(weightGrams: number): number {
  const parsed = weightGramsSchema.safeParse(weightGrams);
  if (!parsed.success) {
    throw new Error(WEIGHT_RANGE_MESSAGE);
  }
  return parsed.data;
}

export function parseWeightKgInput(raw: string): number {
  const parsed = weightKgInputSchema.safeParse(raw);
  if (!parsed.success) {
    throw new Error(WEIGHT_RANGE_MESSAGE);
  }
  return parsed.data;
}

export function weightEntryOnLocalDate(
  entries: readonly WeightEntry[],
  localDate: string
): WeightEntry | undefined {
  return entries.find((entry) => entry.localDate === localDate);
}

/** Display rounding to 1 decimal kilogram; does not mutate stored grams. */
export function formatWeightKg(weightGrams: number): string {
  return (Math.round(weightGrams / 100) / 10).toFixed(1);
}

/**
 * Prefills the weigh-in field. Keeps a second decimal when it is non-zero so
 * editing does not silently drop 0.01 kg precision.
 */
export function formatWeightInputKg(weightGrams: number): string {
  const whole = Math.trunc(weightGrams / 1000);
  const remainder = Math.abs(weightGrams % 1000);
  if (remainder === 0) {
    return `${whole}.0`;
  }
  const digits = String(remainder).padStart(3, '0').replace(/0+$/, '');
  return `${whole}.${digits}`;
}

export type { WeightTrendPoint } from './trend';
export {
  DEFAULT_TREND_WINDOW_DAYS,
  computePeriodTrendChangeGrams,
  computeWeightTrend,
  filterTrendByWindow,
  formatWeightDeltaKg,
} from './trend';
