import { shiftLocalDate } from '../../../shared/date';
import {
  computePeriodTrendChangeGrams,
  formatWeightDeltaKg,
  formatWeightKg,
  type WeightTrendPoint,
} from '../model';
import './WeightTrendChart.css';

export type WeightTimeframe = 30 | 90 | 'all';

const TIMEFRAMES: ReadonlyArray<{ value: WeightTimeframe; label: string }> = [
  { value: 30, label: '30 days' },
  { value: 90, label: '90 days' },
  { value: 'all', label: 'All' },
];

const CHART_WIDTH = 320;
const CHART_HEIGHT = 160;
const PAD = { top: 12, right: 12, bottom: 24, left: 44 };

type WeightTrendChartProps = {
  points: readonly WeightTrendPoint[];
  allEntryCount: number;
  timeframe: WeightTimeframe;
  onTimeframeChange: (timeframe: WeightTimeframe) => void;
};

function timeframePhrase(timeframe: WeightTimeframe): string {
  if (timeframe === 'all') {
    return 'all time';
  }
  return `${timeframe} days`;
}

function calendarDaysBetween(start: string, end: string): number {
  if (start === end) {
    return 0;
  }
  const step = start < end ? 1 : -1;
  let days = 0;
  let cursor = start;
  while (cursor !== end) {
    cursor = shiftLocalDate(cursor, step);
    days += 1;
    if (days > 40000) {
      throw new RangeError('Calendar range is too large');
    }
  }
  return step === 1 ? days : -days;
}

function chartGeometry(points: readonly WeightTrendPoint[]) {
  const first = points[0];
  const last = points[points.length - 1];
  if (!first || !last) {
    return null;
  }
  const xMin = first.localDate;
  const xMax = last.localDate;
  const xSpan = Math.max(1, calendarDaysBetween(xMin, xMax));
  const weights = points.flatMap((point) => [
    point.weightGrams,
    point.rollingAverageGrams,
  ]);
  const yMin = Math.min(...weights);
  const yMax = Math.max(...weights);
  const ySpan = Math.max(1000, yMax - yMin);
  const yPad = ySpan === 1000 && yMax === yMin ? 500 : 0;
  const plotLeft = PAD.left;
  const plotRight = CHART_WIDTH - PAD.right;
  const plotTop = PAD.top;
  const plotBottom = CHART_HEIGHT - PAD.bottom;
  const plotWidth = plotRight - plotLeft;
  const plotHeight = plotBottom - plotTop;

  function xOf(localDate: string): number {
    return (
      plotLeft + (calendarDaysBetween(xMin, localDate) / xSpan) * plotWidth
    );
  }

  function yOf(grams: number): number {
    const low = yMin - yPad;
    const high = yMax + yPad;
    return plotBottom - ((grams - low) / (high - low)) * plotHeight;
  }

  return { xOf, yOf, yMin, yMax };
}

export function WeightTrendChart({
  points,
  allEntryCount,
  timeframe,
  onTimeframeChange,
}: WeightTrendChartProps) {
  const latest = points[points.length - 1];
  const change = computePeriodTrendChangeGrams(points);
  const geometry = points.length >= 2 ? chartGeometry(points) : null;
  const emptyMessage =
    allEntryCount === 0
      ? 'Log your first weight to start seeing your trend.'
      : 'No weight entries in this timeframe.';

  return (
    <section className="weight-trend" aria-labelledby="weight-trend-heading">
      <h3 id="weight-trend-heading" className="weight-trend__heading">
        Trend
      </h3>
      <div
        className="weight-trend__timeframes"
        role="group"
        aria-label="Trend timeframe"
      >
        {TIMEFRAMES.map((option) => (
          <button
            key={String(option.value)}
            type="button"
            className="weight-trend__timeframe"
            aria-pressed={timeframe === option.value}
            onClick={() => {
              onTimeframeChange(option.value);
            }}
          >
            {option.label}
          </button>
        ))}
      </div>
      {latest ? (
        <div className="weight-trend__summary">
          <p>Latest {formatWeightKg(latest.weightGrams)} kg</p>
          <p>7-day average {formatWeightKg(latest.rollingAverageGrams)} kg</p>
          {change !== null ? <p>Trend {formatWeightDeltaKg(change)}</p> : null}
        </div>
      ) : (
        <p className="weight-trend__empty">{emptyMessage}</p>
      )}
      {points.length === 1 ? (
        <p className="weight-trend__empty">
          Log one more day to see your 7-day trend line.
        </p>
      ) : null}
      {geometry && latest ? (
        <svg
          className="weight-trend__chart"
          role="img"
          aria-label={`Weight trend chart for ${timeframePhrase(timeframe)} showing ${points.length} entries, latest 7-day average ${formatWeightKg(latest.rollingAverageGrams)} kg`}
          viewBox={`0 0 ${CHART_WIDTH} ${CHART_HEIGHT}`}
        >
          <text
            className="weight-trend__axis"
            x={4}
            y={PAD.top + 4}
            fill="currentColor"
          >
            {formatWeightKg(geometry.yMax)} kg
          </text>
          <text
            className="weight-trend__axis"
            x={4}
            y={CHART_HEIGHT - PAD.bottom}
            fill="currentColor"
          >
            {formatWeightKg(geometry.yMin)} kg
          </text>
          <polyline
            className="weight-trend__line"
            fill="none"
            points={points
              .map(
                (point) =>
                  `${geometry.xOf(point.localDate)},${geometry.yOf(point.rollingAverageGrams)}`
              )
              .join(' ')}
          />
          {points.map((point) => (
            <circle
              key={point.localDate}
              className="weight-trend__dot"
              cx={geometry.xOf(point.localDate)}
              cy={geometry.yOf(point.weightGrams)}
              r={3.5}
            />
          ))}
        </svg>
      ) : null}
    </section>
  );
}
