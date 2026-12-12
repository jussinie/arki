import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import { WaterTracker } from './WaterTracker';

const trackerCss = readFileSync(
  join(process.cwd(), 'src/features/water/ui/WaterTracker.css'),
  'utf8'
);

type StoredRow = {
  id: string;
  amount_ml: number;
  local_date: string;
  logged_at: string;
};

type GoalRow = {
  user_id: string;
  local_date: string;
  goal_ml: number;
  single_day: boolean;
};

const db = vi.hoisted(() => {
  const rows: StoredRow[] = [];
  const goals: GoalRow[] = [];
  let nextSeq = 0;
  let selectError: Error | null = null;
  let upsertError: Error | null = null;

  const from = vi.fn((table: string) => {
    if (table === 'water_goals') {
      return {
        select: (columns: string) => {
          if (columns !== 'local_date, goal_ml, single_day') {
            throw new Error(`Unexpected columns ${columns}`);
          }
          return {
            order: async (
              column: string,
              options?: { ascending?: boolean }
            ) => {
              if (column !== 'local_date' || options?.ascending !== true) {
                throw new Error('Goal rows are read ordered by local_date asc');
              }
              const sorted = [...goals]
                .sort((a, b) => a.local_date.localeCompare(b.local_date))
                .map(({ local_date, goal_ml, single_day }) => ({
                  local_date,
                  goal_ml,
                  single_day,
                }));
              return { data: sorted, error: null };
            },
          };
        },
        upsert: () => {
          throw new Error('The Water page never writes the water goal');
        },
      };
    }

    return {
      select: (_columns?: string) => ({
        maybeSingle: async () => ({ data: null, error: null }),
        eq: (column: 'local_date' | 'id', value: string) => {
          const filtered = rows.filter((row) => row[column] === value);
          return {
            order: async () => {
              if (selectError) {
                return { data: null, error: selectError };
              }
              const sorted = [...filtered].sort((a, b) =>
                a.logged_at.localeCompare(b.logged_at)
              );
              return {
                data: sorted.map(({ id, amount_ml, local_date }) => ({
                  id,
                  amount_ml,
                  local_date,
                })),
                error: null,
              };
            },
            single: async () => {
              const found = filtered[0];
              if (!found) {
                return {
                  data: null,
                  error: new Error(`Row not found for ${column}=${value}`),
                };
              }
              return {
                data: {
                  id: found.id,
                  amount_ml: found.amount_ml,
                  local_date: found.local_date,
                },
                error: null,
              };
            },
          };
        },
      }),
      upsert: (
        payload: { id: string; amount_ml: number; local_date: string },
        options?: { ignoreDuplicates?: boolean }
      ) => ({
        select: () => ({
          maybeSingle: async () => {
            if (upsertError) {
              return { data: null, error: upsertError };
            }
            const existing = rows.find((row) => row.id === payload.id);
            if (existing) {
              return options?.ignoreDuplicates
                ? { data: null, error: null }
                : {
                    data: {
                      id: existing.id,
                      amount_ml: existing.amount_ml,
                      local_date: existing.local_date,
                    },
                    error: null,
                  };
            }
            nextSeq += 1;
            const stored: StoredRow = {
              ...payload,
              logged_at: String(nextSeq).padStart(8, '0'),
            };
            rows.push(stored);
            return {
              data: {
                id: stored.id,
                amount_ml: stored.amount_ml,
                local_date: stored.local_date,
              },
              error: null,
            };
          },
        }),
      }),
    };
  });

  return {
    from,
    seed(nextRows: StoredRow[]) {
      rows.push(...nextRows);
    },
    seedGoal(localDate: string, goalMl: number, singleDay: boolean) {
      goals.push({
        user_id: 'synthetic-user',
        local_date: localDate,
        goal_ml: goalMl,
        single_day: singleDay,
      });
    },
    setSelectError(error: Error | null) {
      selectError = error;
    },
    setUpsertError(error: Error | null) {
      upsertError = error;
    },
    reset() {
      rows.length = 0;
      goals.length = 0;
      nextSeq = 0;
      selectError = null;
      upsertError = null;
      from.mockClear();
    },
  };
});

vi.mock('../../../shared/supabase', () => ({
  supabase: {
    from: db.from,
    auth: {
      getSession: async () => ({
        data: {
          session: {
            user: { id: 'synthetic-user', email: 'test@example.com' },
          },
        },
        error: null,
      }),
    },
  },
}));

vi.mock('../../../shared/date', () => ({
  getTodayLocalDate: () => {
    throw new Error('Water UI must receive local_date from its caller');
  },
}));

function renderTracker(createOpId?: () => string) {
  const queryClient = new QueryClient({
    defaultOptions: {
      mutations: { retry: false },
      queries: { retry: false },
    },
  });

  function Wrapper({ children }: { children: ReactNode }) {
    return (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    );
  }

  const props = createOpId
    ? { localDate: '2026-11-20', createOpId }
    : { localDate: '2026-11-20' };

  return {
    queryClient,
    ...render(<WaterTracker {...props} />, { wrapper: Wrapper }),
  };
}

beforeEach(() => {
  db.reset();
  // These tests focus on the entries list; give the day a 2 L goal so the
  // orb readout renders (ARK-49 removed the implicit default goal).
  db.seedGoal('2026-11-19', 2000, false);
  document.head.querySelector('[data-water-tracker]')?.remove();
  const style = document.createElement('style');
  style.dataset.waterTracker = 'true';
  style.textContent = trackerCss;
  document.head.appendChild(style);
});

describe('WaterTracker', () => {
  it('omits the Water heading, date text, and Day’s water total text, centers the orb container, and renders the quick-add buttons under the orb', async () => {
    renderTracker();

    const orb = await screen.findByRole('progressbar', {
      name: 'Daily water goal',
    });
    const firstAddButton = screen.getByRole('button', { name: /^1 dl$/ });
    const lastAddButton = screen.getByRole('button', { name: /^4 dl$/ });

    expect(
      screen.queryByRole('heading', { name: 'Water' })
    ).not.toBeInTheDocument();
    expect(
      screen.queryByText('2026-11-20', { exact: true })
    ).not.toBeInTheDocument();
    expect(screen.queryByText("Day's water total")).not.toBeInTheDocument();
    expect(screen.queryByText('0 ml', { exact: true })).not.toBeInTheDocument();
    expect(
      screen.queryByLabelText('Daily water goal (L)')
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Save goal' })
    ).not.toBeInTheDocument();

    const meter = orb.parentElement;
    expect(meter).toHaveClass('water__goal-meter');
    expect(getComputedStyle(meter as Element).position).toBe('relative');
    const status = meter?.querySelector('.water__goal-status');
    expect(status).toBeInstanceOf(HTMLElement);
    expect(getComputedStyle(status as Element).position).toBe('absolute');

    expect(
      orb.compareDocumentPosition(firstAddButton) &
        Node.DOCUMENT_POSITION_FOLLOWING
    ).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(
      orb.compareDocumentPosition(lastAddButton) &
        Node.DOCUMENT_POSITION_FOLLOWING
    ).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });

  it('shows 0.2 L in the orb for 2026-11-20 after the user adds 2 dl', async () => {
    const createOpId = vi.fn(() => 'op-click');
    const { queryClient } = renderTracker(createOpId);

    const orb = await screen.findByRole('progressbar', {
      name: 'Daily water goal',
    });
    expect(orb).toHaveAttribute('aria-valuetext', '0 ml of 2 L');
    expect(screen.getByText('0 L', { exact: true })).toBeInTheDocument();
    expect(
      screen.queryByText('2026-11-20', { exact: true })
    ).not.toBeInTheDocument();
    expect(screen.queryByText("Day's water total")).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: /250|2[,.]5/ })
    ).not.toBeInTheDocument();
    expect(createOpId).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: /^2 dl$/ }));

    expect(createOpId).toHaveBeenCalledOnce();
    expect(
      await screen.findByText('0.2 L', { exact: true })
    ).toBeInTheDocument();
    expect(orb).toHaveAttribute('aria-valuetext', '200 ml of 2 L');
    expect(screen.queryByText('0 L', { exact: true })).not.toBeInTheDocument();
    expect(
      within(screen.getByRole('list', { name: 'Water entries' }))
        .getAllByRole('listitem')
        .map((item) => item.textContent?.replace(/\s+/g, ' ').trim())
    ).toEqual(['200 ml']);
    expect(queryClient.getQueryData(['water-entries', '2026-11-20'])).toEqual([
      { id: 'op-click', amountMl: 200, localDate: '2026-11-20' },
    ]);
  });

  it('adds 100, 200, 300, and 400 ml when the user clicks 1, 2, 3, and 4 dl', async () => {
    let nextId = 0;
    const createOpId = vi.fn(() => {
      nextId += 1;
      return `op-dl-${nextId}`;
    });
    const { queryClient } = renderTracker(createOpId);

    expect(
      await screen.findByRole('button', { name: /^1 dl$/ })
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^2 dl$/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^3 dl$/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^4 dl$/ })).toBeInTheDocument();
    expect(createOpId).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: /^1 dl$/ }));
    expect(
      await screen.findByText('0.1 L', { exact: true })
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /^2 dl$/ }));
    expect(
      await screen.findByText('0.3 L', { exact: true })
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /^3 dl$/ }));
    expect(
      await screen.findByText('0.6 L', { exact: true })
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /^4 dl$/ }));
    expect(await screen.findByText('1 L', { exact: true })).toBeInTheDocument();

    expect(createOpId).toHaveBeenCalledTimes(4);
    expect(
      within(screen.getByRole('list', { name: 'Water entries' }))
        .getAllByRole('listitem')
        .map((item) => item.textContent?.replace(/\s+/g, ' ').trim())
    ).toEqual(['100 ml', '200 ml', '300 ml', '400 ml']);
    expect(queryClient.getQueryData(['water-entries', '2026-11-20'])).toEqual([
      { id: 'op-dl-1', amountMl: 100, localDate: '2026-11-20' },
      { id: 'op-dl-2', amountMl: 200, localDate: '2026-11-20' },
      { id: 'op-dl-3', amountMl: 300, localDate: '2026-11-20' },
      { id: 'op-dl-4', amountMl: 400, localDate: '2026-11-20' },
    ]);
  });

  it('shows 200 ml and 500 ml entries and a 700 ml total for 2026-11-20', async () => {
    db.seed([
      {
        id: 'entry-500',
        amount_ml: 500,
        local_date: '2026-11-20',
        logged_at: '2026-11-21T00:30:00.000Z',
      },
      {
        id: 'entry-200',
        amount_ml: 200,
        local_date: '2026-11-20',
        logged_at: '2026-11-19T23:30:00.000Z',
      },
      {
        id: 'other-day',
        amount_ml: 999,
        local_date: '2026-11-21',
        logged_at: '2026-11-20T12:00:00.000Z',
      },
    ]);
    renderTracker();

    const list = await screen.findByRole('list', { name: 'Water entries' });
    const items = within(list).getAllByRole('listitem');
    expect(items).toHaveLength(2);
    expect(items[0]).toHaveTextContent(/^200 ml$/);
    expect(items[1]).toHaveTextContent(/^500 ml$/);
    const orb = await screen.findByRole('progressbar', {
      name: 'Daily water goal',
    });
    expect(orb).toHaveAttribute('aria-valuetext', '700 ml of 2 L');
    expect(screen.getByText('0.7 L', { exact: true })).toBeInTheDocument();
    expect(
      screen.queryByText('999 ml', { exact: true })
    ).not.toBeInTheDocument();
    expect(list).not.toHaveTextContent('999');
  });

  it('keeps the open day list current after another entry is added', async () => {
    db.seed([
      {
        id: 'entry-200',
        amount_ml: 200,
        local_date: '2026-11-20',
        logged_at: '2026-11-19T23:30:00.000Z',
      },
      {
        id: 'entry-500',
        amount_ml: 500,
        local_date: '2026-11-20',
        logged_at: '2026-11-21T00:30:00.000Z',
      },
    ]);
    renderTracker(() => 'op-added');

    expect(
      await screen.findByText('0.7 L', { exact: true })
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /^1 dl$/ }));

    expect(
      await screen.findByText('0.8 L', { exact: true })
    ).toBeInTheDocument();
    expect(
      screen.getByRole('progressbar', { name: 'Daily water goal' })
    ).toHaveAttribute('aria-valuetext', '800 ml of 2 L');
    const labels = within(screen.getByRole('list', { name: 'Water entries' }))
      .getAllByRole('listitem')
      .map((item) => item.textContent?.replace(/\s+/g, ' ').trim());
    expect(labels).toContain('100 ml');
    expect(labels).toContain('200 ml');
    expect(labels).toContain('500 ml');
  });

  it('lists two 200 ml entries separately and totals 400 ml', async () => {
    db.seed([
      {
        id: 'first-200',
        amount_ml: 200,
        local_date: '2026-11-20',
        logged_at: '2026-11-20T08:00:00.000Z',
      },
      {
        id: 'second-200',
        amount_ml: 200,
        local_date: '2026-11-20',
        logged_at: '2026-11-20T09:00:00.000Z',
      },
    ]);
    renderTracker();

    const list = await screen.findByRole('list', { name: 'Water entries' });
    expect(
      within(list)
        .getAllByRole('listitem')
        .map((item) => item.textContent?.replace(/\s+/g, ' ').trim())
    ).toEqual(['200 ml', '200 ml']);
    const orb = await screen.findByRole('progressbar', {
      name: 'Daily water goal',
    });
    expect(orb).toHaveAttribute('aria-valuetext', '400 ml of 2 L');
    expect(screen.getByText('0.4 L', { exact: true })).toBeInTheDocument();
  });

  it('omits the Water entries list when the open day has none', async () => {
    renderTracker();

    expect(
      await screen.findByRole('progressbar', { name: 'Daily water goal' })
    ).toHaveAttribute('aria-valuetext', '0 ml of 2 L');
    expect(
      screen.queryByRole('list', { name: 'Water entries' })
    ).not.toBeInTheDocument();
  });

  it('replaces the entry list when the open local_date changes', async () => {
    db.seed([
      {
        id: 'entry-200',
        amount_ml: 200,
        local_date: '2026-11-20',
        logged_at: '2026-11-19T23:30:00.000Z',
      },
      {
        id: 'entry-500',
        amount_ml: 500,
        local_date: '2026-11-20',
        logged_at: '2026-11-21T00:30:00.000Z',
      },
      {
        id: 'other-day',
        amount_ml: 999,
        local_date: '2026-11-21',
        logged_at: '2026-11-20T12:00:00.000Z',
      },
    ]);
    const { rerender } = renderTracker();

    const firstList = await screen.findByRole('list', {
      name: 'Water entries',
    });
    expect(
      within(firstList)
        .getAllByRole('listitem')
        .map((item) => item.textContent?.replace(/\s+/g, ' ').trim())
    ).toEqual(['200 ml', '500 ml']);

    rerender(<WaterTracker localDate="2026-11-21" />);

    const nextList = await screen.findByRole('list', { name: 'Water entries' });
    expect(
      within(nextList)
        .getAllByRole('listitem')
        .map((item) => item.textContent?.replace(/\s+/g, ' ').trim())
    ).toEqual(['999 ml']);
    expect(
      screen.getByRole('progressbar', { name: 'Daily water goal' })
    ).toHaveAttribute('aria-valuetext', '999 ml of 2 L');
    expect(
      screen.queryByText('200 ml', { exact: true })
    ).not.toBeInTheDocument();
    expect(
      screen.queryByText('500 ml', { exact: true })
    ).not.toBeInTheDocument();
  });

  it('keeps the open day list when adding water fails', async () => {
    db.seed([
      {
        id: 'entry-200',
        amount_ml: 200,
        local_date: '2026-11-20',
        logged_at: '2026-11-19T23:30:00.000Z',
      },
      {
        id: 'entry-500',
        amount_ml: 500,
        local_date: '2026-11-20',
        logged_at: '2026-11-21T00:30:00.000Z',
      },
    ]);
    renderTracker(() => 'op-fail');

    expect(
      await screen.findByText('0.7 L', { exact: true })
    ).toBeInTheDocument();
    db.setUpsertError(new Error('insert failed'));
    fireEvent.click(screen.getByRole('button', { name: /^1 dl$/ }));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Could not add water. Try again.'
    );
    expect(
      within(screen.getByRole('list', { name: 'Water entries' }))
        .getAllByRole('listitem')
        .map((item) => item.textContent?.replace(/\s+/g, ' ').trim())
    ).toEqual(['200 ml', '500 ml']);
    expect(
      screen.getByRole('progressbar', { name: 'Daily water goal' })
    ).toHaveAttribute('aria-valuetext', '700 ml of 2 L');
    expect(
      screen.queryByText('100 ml', { exact: true })
    ).not.toBeInTheDocument();
  });

  it('lists 1 ml and 5000 ml entries and a 5001 ml total', async () => {
    db.seed([
      {
        id: 'min-amount',
        amount_ml: 1,
        local_date: '2026-11-20',
        logged_at: '2026-11-20T08:00:00.000Z',
      },
      {
        id: 'max-amount',
        amount_ml: 5000,
        local_date: '2026-11-20',
        logged_at: '2026-11-20T09:00:00.000Z',
      },
    ]);
    renderTracker();

    const list = await screen.findByRole('list', { name: 'Water entries' });
    expect(
      within(list)
        .getAllByRole('listitem')
        .map((item) => item.textContent?.replace(/\s+/g, ' ').trim())
    ).toEqual(['1 ml', '5000 ml']);
    const orb = await screen.findByRole('progressbar', {
      name: 'Daily water goal',
    });
    expect(orb).toHaveAttribute('aria-valuetext', '5001 ml of 2 L');
    expect(screen.getByText('5.001 L', { exact: true })).toBeInTheDocument();
  });

  it('lists a successful add after an earlier add failed', async () => {
    renderTracker(() => 'op-retry');
    expect(await screen.findByText('0 L', { exact: true })).toBeInTheDocument();

    db.setUpsertError(new Error('insert failed'));
    fireEvent.click(screen.getByRole('button', { name: /^1 dl$/ }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Could not add water. Try again.'
    );
    expect(
      screen.queryByRole('list', { name: 'Water entries' })
    ).not.toBeInTheDocument();

    db.setUpsertError(null);
    fireEvent.click(screen.getByRole('button', { name: /^1 dl$/ }));

    const list = await screen.findByRole('list', { name: 'Water entries' });
    expect(
      within(list)
        .getAllByRole('listitem')
        .map((item) => item.textContent?.replace(/\s+/g, ' ').trim())
    ).toEqual(['100 ml']);
    expect(
      screen.getByRole('progressbar', { name: 'Daily water goal' })
    ).toHaveAttribute('aria-valuetext', '100 ml of 2 L');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('shows an error alert instead of the orb when loading water entries fails', async () => {
    db.setSelectError(new Error('network error'));
    renderTracker();

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Unable to load water entries. Please reload.'
    );
    expect(
      screen.queryByRole('progressbar', { name: 'Daily water goal' })
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: /^1 dl$/ })
    ).not.toBeInTheDocument();
  });

  it('shows an error alert when adding water fails', async () => {
    renderTracker(() => 'op-fail');
    expect(await screen.findByText('0 L', { exact: true })).toBeInTheDocument();

    db.setUpsertError(new Error('insert failed'));
    fireEvent.click(screen.getByRole('button', { name: /^2 dl$/ }));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Could not add water. Try again.'
    );
    expect(screen.getByText('0 L', { exact: true })).toBeInTheDocument();
  });
});
