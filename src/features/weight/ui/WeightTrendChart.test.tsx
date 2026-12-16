import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import { computeWeightTrend, filterTrendByWindow } from '../model';
import { WeightTrendChart } from './WeightTrendChart';

const today = '2026-12-16';

const sparseEntries = [
  { localDate: '2026-12-08', weightGrams: 73000 },
  { localDate: '2026-12-12', weightGrams: 72400 },
  { localDate: '2026-12-16', weightGrams: 72000 },
];

function visiblePoints(
  entries: typeof sparseEntries,
  timeframe: 30 | 90 | 'all' = 30
) {
  return filterTrendByWindow(computeWeightTrend(entries), today, timeframe);
}

describe('WeightTrendChart', () => {
  it('asks for a first weigh-in when there are no entries at all', () => {
    render(
      <WeightTrendChart
        points={[]}
        allEntryCount={0}
        timeframe={30}
        onTimeframeChange={() => undefined}
      />
    );

    expect(screen.getByRole('button', { name: '30 days' })).toHaveAttribute(
      'aria-pressed',
      'true'
    );
    expect(
      screen.getByText('Log your first weight to start seeing your trend.')
    ).toBeInTheDocument();
    expect(screen.queryByRole('img')).not.toBeInTheDocument();
  });

  it('says when entries exist outside the selected timeframe', () => {
    render(
      <WeightTrendChart
        points={[]}
        allEntryCount={1}
        timeframe={30}
        onTimeframeChange={() => undefined}
      />
    );

    expect(
      screen.getByText('No weight entries in this timeframe.')
    ).toBeInTheDocument();
  });

  it('shows a single-entry readout instead of a degenerate line', () => {
    const points = visiblePoints([sparseEntries[2]!]);
    render(
      <WeightTrendChart
        points={points}
        allEntryCount={1}
        timeframe={30}
        onTimeframeChange={() => undefined}
      />
    );

    expect(screen.getByText('Latest 72.0 kg')).toBeInTheDocument();
    expect(screen.getByText('7-day average 72.0 kg')).toBeInTheDocument();
    expect(screen.queryByText(/Trend /)).not.toBeInTheDocument();
    expect(
      screen.getByText('Log one more day to see your 7-day trend line.')
    ).toBeInTheDocument();
    expect(screen.queryByRole('img')).not.toBeInTheDocument();
  });

  it('plots sparse multi-day entries on an accessible SVG chart', () => {
    const points = visiblePoints(sparseEntries);
    render(
      <WeightTrendChart
        points={points}
        allEntryCount={3}
        timeframe={30}
        onTimeframeChange={() => undefined}
      />
    );

    expect(screen.getByText('Latest 72.0 kg')).toBeInTheDocument();
    expect(screen.getByText('7-day average 72.2 kg')).toBeInTheDocument();
    expect(screen.getByText('Trend \u22120.8 kg')).toBeInTheDocument();
    expect(
      screen.getByRole('img', {
        name: 'Weight trend chart for 30 days showing 3 entries, latest 7-day average 72.2 kg',
      })
    ).toBeInTheDocument();
  });

  it('spaces dots by calendar date rather than entry index', () => {
    const points = computeWeightTrend([
      { localDate: '2026-12-08', weightGrams: 73000 },
      { localDate: '2026-12-09', weightGrams: 72500 },
      { localDate: '2026-12-16', weightGrams: 72000 },
    ]);
    render(
      <WeightTrendChart
        points={points}
        allEntryCount={3}
        timeframe={30}
        onTimeframeChange={() => undefined}
      />
    );

    const chart = screen.getByRole('img');
    const dots = chart.querySelectorAll('circle');
    expect(dots).toHaveLength(3);
    const firstX = Number(dots[0]?.getAttribute('cx'));
    const middleX = Number(dots[1]?.getAttribute('cx'));
    const lastX = Number(dots[2]?.getAttribute('cx'));
    const span = lastX - firstX;
    expect((middleX - firstX) / span).toBeCloseTo(1 / 8, 5);
    expect((middleX - firstX) / span).not.toBeCloseTo(0.5, 1);

    const polyline = chart.querySelector('polyline');
    const lineYs = polyline
      ?.getAttribute('points')
      ?.split(' ')
      .map((pair) => Number(pair.split(',')[1]));
    const middleDotY = Number(dots[1]?.getAttribute('cy'));
    expect(lineYs?.[1]).not.toBe(middleDotY);
  });

  it('reports timeframe changes from the toggle buttons', () => {
    const onTimeframeChange = vi.fn();
    render(
      <WeightTrendChart
        points={visiblePoints(sparseEntries)}
        allEntryCount={3}
        timeframe={30}
        onTimeframeChange={onTimeframeChange}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: '90 days' }));
    fireEvent.click(screen.getByRole('button', { name: 'All' }));
    expect(onTimeframeChange).toHaveBeenCalledWith(90);
    expect(onTimeframeChange).toHaveBeenCalledWith('all');
  });
});
