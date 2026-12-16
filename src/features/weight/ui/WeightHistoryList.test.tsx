import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import { formatDisplayDate } from '../../../shared/date';
import { computeWeightTrend } from '../model';
import { WeightHistoryList } from './WeightHistoryList';

const points = computeWeightTrend([
  { localDate: '2026-12-08', weightGrams: 73000 },
  { localDate: '2026-12-12', weightGrams: 72400 },
  { localDate: '2026-12-16', weightGrams: 72000 },
]);

describe('WeightHistoryList', () => {
  it('renders nothing when there are no points in the timeframe', () => {
    const { container } = render(
      <WeightHistoryList
        points={[]}
        selectedDate="2026-12-16"
        onSelectDate={() => undefined}
      />
    );
    expect(container).toBeEmptyDOMElement();
  });

  it('lists sparse entries newest first and highlights the selected day', () => {
    render(
      <WeightHistoryList
        points={points}
        selectedDate="2026-12-12"
        onSelectDate={() => undefined}
      />
    );

    const list = screen.getByRole('list', { name: 'Weight history' });
    const rows = within(list).getAllByRole('button');
    expect(rows.map((row) => row.querySelector('time')?.dateTime)).toEqual([
      '2026-12-16',
      '2026-12-12',
      '2026-12-08',
    ]);
    expect(rows[0]).toHaveTextContent(formatDisplayDate('2026-12-16'));
    expect(rows[0]).toHaveTextContent('72.0 kg');
    expect(rows[0]).toHaveTextContent('7d avg 72.2 kg');
    expect(rows[1]).toHaveAttribute('aria-current', 'date');
    expect(rows[0]).not.toHaveAttribute('aria-current');
  });

  it('selects the logged date when a history row is clicked', () => {
    const onSelectDate = vi.fn();
    render(
      <WeightHistoryList
        points={points}
        selectedDate="2026-12-16"
        onSelectDate={onSelectDate}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: /12 Dec 2026/ }));
    expect(onSelectDate).toHaveBeenCalledWith('2026-12-12');
  });
});
