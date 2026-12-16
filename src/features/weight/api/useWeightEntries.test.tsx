import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  deleteWeightEntry,
  listWeightEntries,
  saveWeightEntry,
  useDeleteWeight,
  useSaveWeight,
  useWeightEntries,
} from './index';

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
                (row) => rowKey(row) !== `${userId}:${localDate}`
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
    reset() {
      entries.length = 0;
      upserts.length = 0;
      deletes.length = 0;
      readError = null;
      writeError = null;
      writeGate = Promise.resolve();
      releaseWrites = null;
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

function createWrapper() {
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

  return { queryClient, wrapper: Wrapper };
}

const todayEntry = {
  localDate: '2026-12-16',
  weightGrams: 72400,
} as const;

beforeEach(() => {
  auth.userId = 'user-1';
  auth.error = null;
  db.reset();
});

describe('listWeightEntries', () => {
  it('returns the weight rows for the signed-in user ordered by local date', async () => {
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

    await expect(listWeightEntries()).resolves.toEqual([
      { localDate: '2026-12-15', weightGrams: 71800 },
      { localDate: '2026-12-16', weightGrams: 72400 },
    ]);
  });

  it('returns an empty list when no weight is stored yet', async () => {
    await expect(listWeightEntries()).resolves.toEqual([]);
  });

  it('propagates read errors', async () => {
    const readError = new Error('permission denied');
    db.setReadError(readError);
    await expect(listWeightEntries()).rejects.toBe(readError);
  });

  it('treats a null list payload as no weight rows', async () => {
    const emptyClient = {
      from: () => ({
        select: () => ({
          order: async () => ({ data: null, error: null }),
        }),
      }),
    };

    await expect(listWeightEntries(emptyClient as never)).resolves.toEqual([]);
  });
});

describe('saveWeightEntry', () => {
  it('upserts a daily weight for the given date', async () => {
    const randomUUID = vi.spyOn(crypto, 'randomUUID');

    await expect(saveWeightEntry({ ...todayEntry }, 'user-1')).resolves.toEqual(
      {
        localDate: '2026-12-16',
        weightGrams: 72400,
      }
    );

    expect(db.entries).toEqual([
      {
        user_id: 'user-1',
        local_date: '2026-12-16',
        weight_grams: 72400,
      },
    ]);
    expect(db.upserts).toEqual([
      {
        user_id: 'user-1',
        local_date: '2026-12-16',
        weight_grams: 72400,
      },
    ]);
    expect(randomUUID).not.toHaveBeenCalled();
    randomUUID.mockRestore();
  });

  it('replaces the stored row for the same date without duplicating', async () => {
    db.entries.push({
      user_id: 'user-1',
      local_date: '2026-12-16',
      weight_grams: 72400,
    });

    await saveWeightEntry(
      { localDate: '2026-12-16', weightGrams: 72600 },
      'user-1'
    );

    expect(db.entries).toEqual([
      {
        user_id: 'user-1',
        local_date: '2026-12-16',
        weight_grams: 72600,
      },
    ]);
  });

  it('rejects a weight outside 10000..500000 g before writing', async () => {
    await expect(
      saveWeightEntry({ localDate: '2026-12-16', weightGrams: 9999 }, 'user-1')
    ).rejects.toThrow('Enter a weight between 10 and 500 kg');
    await expect(
      saveWeightEntry(
        { localDate: '2026-12-16', weightGrams: 500001 },
        'user-1'
      )
    ).rejects.toThrow('Enter a weight between 10 and 500 kg');
    expect(db.from).not.toHaveBeenCalled();
  });

  it('propagates write errors', async () => {
    const writeError = new Error('check constraint violated');
    db.setWriteError(writeError);
    await expect(saveWeightEntry({ ...todayEntry }, 'user-1')).rejects.toBe(
      writeError
    );
  });
});

describe('useWeightEntries', () => {
  it('loads the weight rows once and caches them per user', async () => {
    db.entries.push({
      user_id: 'user-1',
      local_date: '2026-12-16',
      weight_grams: 72400,
    });
    const { queryClient, wrapper } = createWrapper();
    const { result } = renderHook(() => useWeightEntries(), { wrapper });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data).toEqual([
      { localDate: '2026-12-16', weightGrams: 72400 },
    ]);
    expect(db.from).toHaveBeenCalledTimes(1);

    auth.userId = 'user-2';
    db.entries[0] = {
      user_id: 'user-2',
      local_date: '2026-12-15',
      weight_grams: 71800,
    };
    await act(async () => {
      await queryClient.invalidateQueries({ queryKey: ['session'] });
    });

    await waitFor(() =>
      expect(result.current.data).toEqual([
        { localDate: '2026-12-15', weightGrams: 71800 },
      ])
    );
    expect(queryClient.getQueryData(['weight-entries', 'user-1'])).toEqual([
      { localDate: '2026-12-16', weightGrams: 72400 },
    ]);
    expect(queryClient.getQueryData(['weight-entries', 'user-2'])).toEqual([
      { localDate: '2026-12-15', weightGrams: 71800 },
    ]);
  });

  it('does not fetch weights when there is no signed-in user', async () => {
    auth.userId = null;
    const { result } = renderHook(() => useWeightEntries(), {
      wrapper: createWrapper().wrapper,
    });

    expect(result.current.fetchStatus).toBe('idle');
    expect(result.current.data).toBeUndefined();
    expect(db.from).not.toHaveBeenCalled();
  });
});

describe('useSaveWeight', () => {
  it('rejects a save when the user is signed out before writing', async () => {
    auth.userId = null;
    const { result } = renderHook(() => useSaveWeight(), {
      wrapper: createWrapper().wrapper,
    });

    await act(async () => {
      await expect(
        result.current.mutateAsync({ ...todayEntry })
      ).rejects.toThrow('Not signed in');
    });
    expect(db.from).not.toHaveBeenCalled();
    expect(db.upserts).toEqual([]);
  });

  it('rejects a save when reading the session fails', async () => {
    const sessionError = new Error('session store unreadable');
    auth.error = sessionError;
    const { result } = renderHook(() => useSaveWeight(), {
      wrapper: createWrapper().wrapper,
    });

    await act(async () => {
      await expect(result.current.mutateAsync({ ...todayEntry })).rejects.toBe(
        sessionError
      );
    });
    expect(db.from).not.toHaveBeenCalled();
  });

  it('shows the new weight immediately, then restores the previous rows when the write fails', async () => {
    const { queryClient, wrapper } = createWrapper();
    const { result } = renderHook(
      () => ({ entries: useWeightEntries(), save: useSaveWeight() }),
      { wrapper }
    );

    await waitFor(() => expect(result.current.entries.isSuccess).toBe(true));
    db.setWriteError(new Error('permission denied'));
    const releaseWrites = db.holdWrites();

    let saveResult: Promise<unknown> | undefined;
    act(() => {
      saveResult = result.current.save
        .mutateAsync({ ...todayEntry })
        .catch((error) => error);
    });

    await waitFor(() =>
      expect(queryClient.getQueryData(['weight-entries', 'user-1'])).toEqual([
        { localDate: '2026-12-16', weightGrams: 72400 },
      ])
    );

    releaseWrites();
    await act(async () => {
      await saveResult;
    });

    await waitFor(() => expect(result.current.save.isError).toBe(true));
    expect(queryClient.getQueryData(['weight-entries', 'user-1'])).toEqual([]);
    expect(db.entries).toEqual([]);
  });

  it('drops the optimistic weight row when the write fails and no rows were cached', async () => {
    const { queryClient, wrapper } = createWrapper();
    const { result } = renderHook(() => useSaveWeight(), { wrapper });

    db.setWriteError(new Error('permission denied'));
    const releaseWrites = db.holdWrites();

    let saveResult: Promise<unknown> | undefined;
    act(() => {
      saveResult = result.current
        .mutateAsync({ ...todayEntry })
        .catch((error) => error);
    });

    await waitFor(() =>
      expect(queryClient.getQueryData(['weight-entries', 'user-1'])).toEqual([
        { localDate: '2026-12-16', weightGrams: 72400 },
      ])
    );

    releaseWrites();
    await act(async () => {
      await saveResult;
    });

    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(
      queryClient.getQueryData(['weight-entries', 'user-1'])
    ).toBeUndefined();
    expect(db.entries).toEqual([]);
  });

  it('rejects a weight outside 10000..500000 g before writing', async () => {
    const { result } = renderHook(() => useSaveWeight(), {
      wrapper: createWrapper().wrapper,
    });

    await act(async () => {
      await expect(
        result.current.mutateAsync({
          localDate: '2026-12-16',
          weightGrams: 9999,
        })
      ).rejects.toThrow('Enter a weight between 10 and 500 kg');
      await expect(
        result.current.mutateAsync({
          localDate: '2026-12-16',
          weightGrams: 500001,
        })
      ).rejects.toThrow('Enter a weight between 10 and 500 kg');
    });
    expect(db.from).not.toHaveBeenCalled();
    expect(db.upserts).toEqual([]);
  });

  it('queues a second save until the first write finishes', async () => {
    const { queryClient, wrapper } = createWrapper();
    const { result } = renderHook(
      () => ({ entries: useWeightEntries(), save: useSaveWeight() }),
      { wrapper }
    );

    await waitFor(() => expect(result.current.entries.isSuccess).toBe(true));
    const releaseWrites = db.holdWrites();

    let first: Promise<unknown> | undefined;
    act(() => {
      first = result.current.save.mutateAsync({ ...todayEntry });
    });
    await waitFor(() =>
      expect(db.upserts).toEqual([
        {
          user_id: 'user-1',
          local_date: '2026-12-16',
          weight_grams: 72400,
        },
      ])
    );
    expect(queryClient.getQueryData(['weight-entries', 'user-1'])).toEqual([
      { localDate: '2026-12-16', weightGrams: 72400 },
    ]);

    let second: Promise<unknown> | undefined;
    act(() => {
      second = result.current.save.mutateAsync({
        localDate: '2026-12-16',
        weightGrams: 72600,
      });
    });

    expect(db.upserts).toEqual([
      {
        user_id: 'user-1',
        local_date: '2026-12-16',
        weight_grams: 72400,
      },
    ]);
    expect(queryClient.getQueryData(['weight-entries', 'user-1'])).toEqual([
      { localDate: '2026-12-16', weightGrams: 72400 },
    ]);

    releaseWrites();
    await act(async () => {
      await first;
      await second;
    });

    await waitFor(() =>
      expect(queryClient.getQueryData(['weight-entries', 'user-1'])).toEqual([
        { localDate: '2026-12-16', weightGrams: 72600 },
      ])
    );
    expect(db.entries).toEqual([
      {
        user_id: 'user-1',
        local_date: '2026-12-16',
        weight_grams: 72600,
      },
    ]);
    expect(db.upserts).toEqual([
      {
        user_id: 'user-1',
        local_date: '2026-12-16',
        weight_grams: 72400,
      },
      {
        user_id: 'user-1',
        local_date: '2026-12-16',
        weight_grams: 72600,
      },
    ]);
  });

  it('replaces the cached row for the same date without duplicating', async () => {
    db.entries.push({
      user_id: 'user-1',
      local_date: '2026-12-16',
      weight_grams: 72400,
    });
    const { queryClient, wrapper } = createWrapper();
    const { result } = renderHook(
      () => ({ entries: useWeightEntries(), save: useSaveWeight() }),
      { wrapper }
    );

    await waitFor(() => expect(result.current.entries.isSuccess).toBe(true));

    await act(async () => {
      await result.current.save.mutateAsync({
        localDate: '2026-12-16',
        weightGrams: 72600,
      });
    });

    await waitFor(() =>
      expect(queryClient.getQueryData(['weight-entries', 'user-1'])).toEqual([
        { localDate: '2026-12-16', weightGrams: 72600 },
      ])
    );
  });

  it('inserts an earlier date into the cached list in local_date order', async () => {
    db.entries.push({
      user_id: 'user-1',
      local_date: '2026-12-16',
      weight_grams: 72400,
    });
    const { queryClient, wrapper } = createWrapper();
    const { result } = renderHook(
      () => ({ entries: useWeightEntries(), save: useSaveWeight() }),
      { wrapper }
    );

    await waitFor(() => expect(result.current.entries.isSuccess).toBe(true));

    await act(async () => {
      await result.current.save.mutateAsync({
        localDate: '2026-12-15',
        weightGrams: 71800,
      });
    });

    await waitFor(() =>
      expect(queryClient.getQueryData(['weight-entries', 'user-1'])).toEqual([
        { localDate: '2026-12-15', weightGrams: 71800 },
        { localDate: '2026-12-16', weightGrams: 72400 },
      ])
    );
  });
});

describe('deleteWeightEntry', () => {
  it('deletes the row for the given user and local date', async () => {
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

    await deleteWeightEntry('2026-12-16', 'user-1');

    expect(db.entries).toEqual([
      {
        user_id: 'user-1',
        local_date: '2026-12-15',
        weight_grams: 71800,
      },
    ]);
    expect(db.deletes).toEqual([
      { user_id: 'user-1', local_date: '2026-12-16' },
    ]);
  });

  it('propagates delete errors', async () => {
    const writeError = new Error('permission denied');
    db.setWriteError(writeError);
    await expect(deleteWeightEntry('2026-12-16', 'user-1')).rejects.toBe(
      writeError
    );
  });
});

describe('useDeleteWeight', () => {
  it('rejects a delete when the user is signed out before writing', async () => {
    auth.userId = null;
    const { result } = renderHook(() => useDeleteWeight(), {
      wrapper: createWrapper().wrapper,
    });

    await act(async () => {
      await expect(result.current.mutateAsync('2026-12-16')).rejects.toThrow(
        'Not signed in'
      );
    });
    expect(db.from).not.toHaveBeenCalled();
    expect(db.deletes).toEqual([]);
  });

  it('removes the row immediately, then restores it when the delete fails', async () => {
    db.entries.push({
      user_id: 'user-1',
      local_date: '2026-12-16',
      weight_grams: 72400,
    });
    const { queryClient, wrapper } = createWrapper();
    const { result } = renderHook(
      () => ({ entries: useWeightEntries(), remove: useDeleteWeight() }),
      { wrapper }
    );

    await waitFor(() => expect(result.current.entries.isSuccess).toBe(true));
    db.setWriteError(new Error('network down'));
    const releaseWrites = db.holdWrites();

    let deleteResult: Promise<unknown> | undefined;
    act(() => {
      deleteResult = result.current.remove
        .mutateAsync('2026-12-16')
        .catch((error) => error);
    });

    await waitFor(() =>
      expect(queryClient.getQueryData(['weight-entries', 'user-1'])).toEqual([])
    );

    releaseWrites();
    await act(async () => {
      await deleteResult;
    });

    await waitFor(() => expect(result.current.remove.isError).toBe(true));
    expect(queryClient.getQueryData(['weight-entries', 'user-1'])).toEqual([
      { localDate: '2026-12-16', weightGrams: 72400 },
    ]);
    expect(db.entries).toEqual([
      {
        user_id: 'user-1',
        local_date: '2026-12-16',
        weight_grams: 72400,
      },
    ]);
  });

  it('removes only the deleted date from the cached list', async () => {
    db.entries.push(
      {
        user_id: 'user-1',
        local_date: '2026-12-15',
        weight_grams: 71800,
      },
      {
        user_id: 'user-1',
        local_date: '2026-12-16',
        weight_grams: 72400,
      }
    );
    const { queryClient, wrapper } = createWrapper();
    const { result } = renderHook(
      () => ({ entries: useWeightEntries(), remove: useDeleteWeight() }),
      { wrapper }
    );

    await waitFor(() => expect(result.current.entries.isSuccess).toBe(true));

    await act(async () => {
      await result.current.remove.mutateAsync('2026-12-16');
    });

    await waitFor(() =>
      expect(queryClient.getQueryData(['weight-entries', 'user-1'])).toEqual([
        { localDate: '2026-12-15', weightGrams: 71800 },
      ])
    );
    expect(db.entries).toEqual([
      {
        user_id: 'user-1',
        local_date: '2026-12-15',
        weight_grams: 71800,
      },
    ]);
  });
});
