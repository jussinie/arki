import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import { WeightTracker } from './WeightTracker';

type WeightRow = {
  user_id: string;
  local_date: string;
  weight_grams: number;
};

const auth = vi.hoisted(() => ({
  userId: 'user-1' as string | null,
  error: null as Error | null,
}));

const db = vi.hoisted(() => {
  const entries: WeightRow[] = [];
  let readError: Error | null = null;
  let writeError: Error | null = null;
  let writeGate: Promise<void> = Promise.resolve();
  let releaseWrites: (() => void) | null = null;
  let readGate: Promise<void> = Promise.resolve();
  let releaseReads: (() => void) | null = null;
  const upserts: Array<WeightRow> = [];
  const deletes: Array<{ user_id: string; local_date: string }> = [];

  const rowKey = (row: Pick<WeightRow, 'user_id' | 'local_date'>) =>
    `${row.user_id}:${row.local_date}`;

  const from = vi.fn((table: string) => {
    if (table !== 'weight_entries') {
      throw new Error(`Unexpected table ${table}`);
    }
    return {
      select: (columns: string) => {
        if (columns !== 'local_date, weight_grams') {
          throw new Error(`Unexpected columns ${columns}`);
        }
        return {
          order: async (column: string, options?: { ascending?: boolean }) => {
            if (column !== 'local_date' || options?.ascending !== true) {
              throw new Error('Weight rows are read ordered by local_date asc');
            }
            await readGate;
            if (readError) return { data: null, error: readError };
            const rows = [...entries]
              .sort((a, b) => a.local_date.localeCompare(b.local_date))
              .map(({ local_date, weight_grams }) => ({
                local_date,
                weight_grams,
              }));
            return { data: rows, error: null };
          },
        };
      },
      upsert: (payload: WeightRow, options?: { onConflict?: string }) => {
        upserts.push({ ...payload });
        if (options?.onConflict !== 'user_id,local_date') {
          throw new Error('Weight writes conflict on user_id, local_date');
        }
        return {
          select: () => ({
            single: async () => {
              await writeGate;
              if (writeError) return { data: null, error: writeError };
              const existing = entries.find(
                (row) => rowKey(row) === rowKey(payload)
              );
              if (existing) {
                existing.weight_grams = payload.weight_grams;
              } else {
                entries.push({ ...payload });
              }
              return {
                data: {
                  local_date: payload.local_date,
                  weight_grams: payload.weight_grams,
                },
                error: null,
              };
            },
          }),
        };
      },
      delete: () => ({
        eq: (column: string, userId: string) => {
          if (column !== 'user_id') {
            throw new Error(`Unexpected delete filter ${column}`);
          }
          return {
            eq: async (column2: string, localDate: string) => {
              if (column2 !== 'local_date') {
                throw new Error(`Unexpected delete filter ${column2}`);
              }
              deletes.push({ user_id: userId, local_date: localDate });
              await writeGate;
              if (writeError) return { error: writeError };
              const remaining = entries.filter(
                (row) =>
                  `${row.user_id}:${row.local_date}` !==
                  `${userId}:${localDate}`
              );
              entries.length = 0;
              entries.push(...remaining);
              return { error: null };
            },
          };
        },
      }),
    };
  });

  return {
    from,
    entries,
    upserts,
    deletes,
    setReadError(error: Error | null) {
      readError = error;
    },
    setWriteError(error: Error | null) {
      writeError = error;
    },
    holdWrites() {
      writeGate = new Promise<void>((resolve) => {
        releaseWrites = resolve;
      });
      return () => {
        writeGate = Promise.resolve();
        releaseWrites?.();
        releaseWrites = null;
      };
    },
    holdReads() {
      readGate = new Promise<void>((resolve) => {
        releaseReads = resolve;
      });
      return () => {
        readGate = Promise.resolve();
        releaseReads?.();
        releaseReads = null;
      };
    },
    reset() {
      entries.length = 0;
      upserts.length = 0;
      deletes.length = 0;
      readError = null;
      writeError = null;
      writeGate = Promise.resolve();
      releaseWrites = null;
      readGate = Promise.resolve();
      releaseReads = null;
      from.mockClear();
    },
  };
});

vi.mock('../../../shared/supabase', () => ({
  supabase: {
    from: db.from,
    auth: {
      getSession: async () => {
        if (auth.error) {
          return { data: { session: null }, error: auth.error };
        }
        if (!auth.userId) {
          return { data: { session: null }, error: null };
        }
        return {
          data: {
            session: {
              user: { id: auth.userId, email: `${auth.userId}@example.com` },
            },
          },
          error: null,
        };
      },
    },
  },
}));

function renderTracker(localDate = '2026-12-16') {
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

  return render(
    <WeightTracker
      localDate={localDate}
      today="2026-12-16"
      onSelectDate={() => undefined}
    />,
    { wrapper: Wrapper }
  );
}

beforeEach(() => {
  auth.userId = 'user-1';
  auth.error = null;
  db.reset();
});

describe('WeightTracker', () => {
  it('shows an empty day and saves a new weight', async () => {
    renderTracker();

    expect(
      await screen.findByText('No weight logged for this day')
    ).toBeInTheDocument();
    expect(screen.getByLabelText('Weight (kg)')).toHaveValue('');
    expect(
      screen.getByRole('button', { name: 'Save weight' })
    ).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Weight (kg)'), {
      target: { value: '72.4' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save weight' }));

    expect(
      await screen.findByText('72.4 kg', { selector: '.weight-tracker__value' })
    ).toBeInTheDocument();
    expect(
      screen.queryByText('No weight logged for this day')
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Update weight' })
    ).toBeInTheDocument();
    expect(db.upserts).toEqual([
      {
        user_id: 'user-1',
        local_date: '2026-12-16',
        weight_grams: 72400,
      },
    ]);
  });

  it('prefills an existing weight and updates it in place', async () => {
    db.entries.push({
      user_id: 'user-1',
      local_date: '2026-12-16',
      weight_grams: 72400,
    });
    renderTracker();

    expect(
      await screen.findByText('72.4 kg', { selector: '.weight-tracker__value' })
    ).toBeInTheDocument();
    expect(screen.getByLabelText('Weight (kg)')).toHaveValue('72.4');
    expect(
      screen.getByRole('button', { name: 'Update weight' })
    ).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Weight (kg)'), {
      target: { value: '72.6' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Update weight' }));

    expect(
      await screen.findByText('72.6 kg', { selector: '.weight-tracker__value' })
    ).toBeInTheDocument();
    expect(db.entries).toEqual([
      {
        user_id: 'user-1',
        local_date: '2026-12-16',
        weight_grams: 72600,
      },
    ]);
  });

  it('prefills a two-decimal stored weight without truncating 0.01 kg', async () => {
    db.entries.push({
      user_id: 'user-1',
      local_date: '2026-12-16',
      weight_grams: 72450,
    });
    renderTracker();

    expect(
      await screen.findByText('72.5 kg', { selector: '.weight-tracker__value' })
    ).toBeInTheDocument();
    expect(screen.getByLabelText('Weight (kg)')).toHaveValue('72.45');
  });

  it('clears the form when switching to a day with no weight', async () => {
    db.entries.push({
      user_id: 'user-1',
      local_date: '2026-12-16',
      weight_grams: 72400,
    });
    const queryClient = new QueryClient({
      defaultOptions: {
        mutations: { retry: false },
        queries: { retry: false },
      },
    });
    function Wrapper({ children }: { children: ReactNode }) {
      return (
        <QueryClientProvider client={queryClient}>
          {children}
        </QueryClientProvider>
      );
    }
    const { rerender } = render(
      <WeightTracker
        localDate="2026-12-16"
        today="2026-12-16"
        onSelectDate={() => undefined}
      />,
      {
        wrapper: Wrapper,
      }
    );

    expect(
      await screen.findByText('72.4 kg', { selector: '.weight-tracker__value' })
    ).toBeInTheDocument();
    expect(screen.getByLabelText('Weight (kg)')).toHaveValue('72.4');

    rerender(
      <WeightTracker
        localDate="2026-12-15"
        today="2026-12-16"
        onSelectDate={() => undefined}
      />
    );

    expect(
      await screen.findByText('No weight logged for this day')
    ).toBeInTheDocument();
    expect(screen.getByLabelText('Weight (kg)')).toHaveValue('');
    expect(
      screen.getByRole('button', { name: 'Save weight' })
    ).toBeInTheDocument();
  });

  it('accepts a comma decimal without writing invalid values', async () => {
    renderTracker('2026-12-15');

    await screen.findByText('No weight logged for this day');
    fireEvent.change(screen.getByLabelText('Weight (kg)'), {
      target: { value: '71,8' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save weight' }));

    expect(
      await screen.findByText('71.8 kg', { selector: '.weight-tracker__value' })
    ).toBeInTheDocument();
    expect(db.upserts).toEqual([
      {
        user_id: 'user-1',
        local_date: '2026-12-15',
        weight_grams: 71800,
      },
    ]);
  });

  it('rejects invalid weights client-side without saving', async () => {
    renderTracker();
    await screen.findByText('No weight logged for this day');

    for (const invalid of ['', '0', '9.9', '500.1', '72.123', 'abc']) {
      fireEvent.change(screen.getByLabelText('Weight (kg)'), {
        target: { value: invalid },
      });
      fireEvent.click(screen.getByRole('button', { name: 'Save weight' }));
      expect(await screen.findByRole('alert')).toHaveTextContent(
        'Enter a weight between 10 and 500 kg'
      );
    }

    expect(db.upserts).toEqual([]);
  });

  it('alerts when a save fails', async () => {
    renderTracker();
    await screen.findByText('No weight logged for this day');
    db.setWriteError(new Error('network down'));

    fireEvent.change(screen.getByLabelText('Weight (kg)'), {
      target: { value: '72.4' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save weight' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Could not save weight. Try again.'
    );
    expect(
      await screen.findByText('No weight logged for this day')
    ).toBeInTheDocument();
  });

  it('shows a loading status while weight entries are fetched', async () => {
    const releaseReads = db.holdReads();
    renderTracker();

    expect(screen.getByRole('status')).toHaveTextContent('Loading weight…');
    releaseReads();
    expect(
      await screen.findByText('No weight logged for this day')
    ).toBeInTheDocument();
  });

  it('alerts when weight entries cannot be loaded', async () => {
    db.setReadError(new Error('permission denied'));
    renderTracker();

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Unable to load weight. Please reload.'
    );
  });

  it('hides Remove weight when the day has no entry', async () => {
    renderTracker();
    await screen.findByText('No weight logged for this day');
    expect(
      screen.queryByRole('button', { name: 'Remove weight' })
    ).not.toBeInTheDocument();
  });

  it('removes a logged weight immediately without a reload', async () => {
    db.entries.push(
      {
        user_id: 'user-1',
        local_date: '2026-12-16',
        weight_grams: 72400,
      },
      {
        user_id: 'user-1',
        local_date: '2026-12-15',
        weight_grams: 71800,
      }
    );
    renderTracker();

    expect(
      await screen.findByText('72.4 kg', { selector: '.weight-tracker__value' })
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Remove weight' }));

    expect(
      await screen.findByText('No weight logged for this day')
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Remove weight' })
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Save weight' })
    ).toBeInTheDocument();
    expect(screen.getByLabelText('Weight (kg)')).toHaveValue('');
    expect(db.deletes).toEqual([
      { user_id: 'user-1', local_date: '2026-12-16' },
    ]);
    expect(db.entries).toEqual([
      {
        user_id: 'user-1',
        local_date: '2026-12-15',
        weight_grams: 71800,
      },
    ]);
  });

  it('restores the entry and alerts when removal fails', async () => {
    db.entries.push({
      user_id: 'user-1',
      local_date: '2026-12-16',
      weight_grams: 72400,
    });
    renderTracker();
    expect(
      await screen.findByText('72.4 kg', { selector: '.weight-tracker__value' })
    ).toBeInTheDocument();
    db.setWriteError(new Error('network down'));

    fireEvent.click(screen.getByRole('button', { name: 'Remove weight' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Could not remove weight. Try again.'
    );
    expect(
      await screen.findByText('72.4 kg', { selector: '.weight-tracker__value' })
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Remove weight' })
    ).toBeInTheDocument();
  });

  it('shows the empty trend prompt and then a single-entry hint after saving', async () => {
    renderTracker();
    expect(
      await screen.findByText(
        'Log your first weight to start seeing your trend.'
      )
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '30 days' })).toHaveAttribute(
      'aria-pressed',
      'true'
    );

    fireEvent.change(screen.getByLabelText('Weight (kg)'), {
      target: { value: '72.0' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save weight' }));

    expect(
      await screen.findByText('Log one more day to see your 7-day trend line.')
    ).toBeInTheDocument();
    expect(
      screen.getByRole('list', { name: 'Weight history' })
    ).toBeInTheDocument();
  });

  it('selects a past day from the history list', async () => {
    const onSelectDate = vi.fn();
    db.entries.push(
      {
        user_id: 'user-1',
        local_date: '2026-12-12',
        weight_grams: 72400,
      },
      {
        user_id: 'user-1',
        local_date: '2026-12-16',
        weight_grams: 72000,
      }
    );
    const queryClient = new QueryClient({
      defaultOptions: {
        mutations: { retry: false },
        queries: { retry: false },
      },
    });
    render(
      <WeightTracker
        localDate="2026-12-16"
        today="2026-12-16"
        onSelectDate={onSelectDate}
      />,
      {
        wrapper: ({ children }: { children: ReactNode }) => (
          <QueryClientProvider client={queryClient}>
            {children}
          </QueryClientProvider>
        ),
      }
    );

    expect(await screen.findByText('Latest 72.0 kg')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /12 Dec 2026/ }));
    expect(onSelectDate).toHaveBeenCalledWith('2026-12-12');
  });

  it('keeps 7-day lookback from days outside the 30-day slice and hides older rows', async () => {
    db.entries.push(
      {
        user_id: 'user-1',
        local_date: '2026-10-01',
        weight_grams: 74000,
      },
      {
        user_id: 'user-1',
        local_date: '2026-11-15',
        weight_grams: 75000,
      },
      {
        user_id: 'user-1',
        local_date: '2026-11-17',
        weight_grams: 73000,
      },
      {
        user_id: 'user-1',
        local_date: '2026-12-16',
        weight_grams: 72000,
      }
    );
    renderTracker();

    const history = await screen.findByRole('list', { name: 'Weight history' });
    expect(history).toHaveTextContent('7d avg 74.0 kg');
    expect(history).not.toHaveTextContent('1 Oct 2026');
    expect(history).not.toHaveTextContent('15 Nov 2026');
    expect(
      screen.getByRole('button', { name: /17 Nov 2026/ })
    ).toHaveTextContent('7d avg 74.0 kg');

    fireEvent.click(screen.getByRole('button', { name: '90 days' }));
    expect(screen.getByRole('button', { name: '90 days' })).toHaveAttribute(
      'aria-pressed',
      'true'
    );
    expect(
      screen.getByRole('list', { name: 'Weight history' })
    ).toHaveTextContent('1 Oct 2026');
    expect(
      screen.getByRole('button', { name: /15 Nov 2026/ })
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'All' }));
    expect(screen.getByRole('button', { name: 'All' })).toHaveAttribute(
      'aria-pressed',
      'true'
    );
    expect(
      screen.getByRole('button', { name: /1 Oct 2026/ })
    ).toBeInTheDocument();
  });
});
