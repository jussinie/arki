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
    expect(
      screen.getByRole('img', {
        name: 'Weight trend chart for 30 days showing 3 entries, latest 7-day average 72.2 kg',
      })
    ).toBeInTheDocument();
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
