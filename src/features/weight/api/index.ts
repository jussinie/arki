import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { SupabaseClient } from '@supabase/supabase-js';
import { useCurrentSession } from '../../session';
import { supabase, type Database } from '../../../shared/supabase';
import { assertWeightGrams, type WeightEntry } from '../model';

type WeightSupabaseClient = Pick<SupabaseClient<Database>, 'from'>;

type WeightEntryRow = Pick<
  Database['public']['Tables']['weight_entries']['Row'],
  'local_date' | 'weight_grams'
>;

const weightEntriesKey = (userId: string | null) =>
  ['weight-entries', userId] as const;

function toWeightEntry(row: WeightEntryRow): WeightEntry {
  return {
    localDate: row.local_date,
    weightGrams: row.weight_grams,
  };
}

async function requireUserId(): Promise<string> {
  const { data, error } = await supabase.auth.getSession();
  if (error) {
    throw error;
  }
  const userId = data.session?.user.id;
  if (!userId) {
    throw new Error('Not signed in');
  }
  return userId;
}

/** Replaces or adds one daily row, keeping the list ordered by local date. */
function upsertWeightEntryRow(
  rows: readonly WeightEntry[],
  saved: WeightEntry
): WeightEntry[] {
  const withoutRow = rows.filter((row) => row.localDate !== saved.localDate);
  return [...withoutRow, saved].sort((a, b) =>
    a.localDate.localeCompare(b.localDate)
  );
}

export async function listWeightEntries(
  client: WeightSupabaseClient = supabase
): Promise<WeightEntry[]> {
  const { data, error } = await client
    .from('weight_entries')
    .select('local_date, weight_grams')
    .order('local_date', { ascending: true });

  if (error) {
    throw error;
  }

  return (data ?? []).map(toWeightEntry);
}

export async function saveWeightEntry(
  entry: WeightEntry,
  userId: string,
  client: WeightSupabaseClient = supabase
): Promise<WeightEntry> {
  const weightGrams = assertWeightGrams(entry.weightGrams);
  const { data, error } = await client
    .from('weight_entries')
    .upsert(
      {
        user_id: userId,
        local_date: entry.localDate,
        weight_grams: weightGrams,
      },
      { onConflict: 'user_id,local_date' }
    )
    .select('local_date, weight_grams')
    .single();

  if (error) {
    throw error;
  }
  return toWeightEntry(data);
}

export function useWeightEntries() {
  const session = useCurrentSession();
  const userId = session.data?.userId ?? null;
  return useQuery({
    queryKey: weightEntriesKey(userId),
    enabled: userId !== null,
    queryFn: () => listWeightEntries(),
  });
}

export async function deleteWeightEntry(
  localDate: string,
  userId: string,
  client: WeightSupabaseClient = supabase
): Promise<void> {
  const { error } = await client
    .from('weight_entries')
    .delete()
    .eq('user_id', userId)
    .eq('local_date', localDate);

  if (error) {
    throw error;
  }
}

function removeWeightEntryRow(
  rows: readonly WeightEntry[],
  localDate: string
): WeightEntry[] {
  return rows.filter((row) => row.localDate !== localDate);
}

export function useSaveWeight() {
  const queryClient = useQueryClient();
  return useMutation({
    scope: { id: 'weight-entry' },
    mutationFn: async (entry: WeightEntry) => {
      const userId = await requireUserId();
      const saved = await saveWeightEntry(entry, userId);
      return { userId, saved };
    },
    onMutate: async (entry) => {
      const userId = await requireUserId();
      const queryKey = weightEntriesKey(userId);
      await queryClient.cancelQueries({ queryKey });
      const previous =
        queryClient.getQueryData<readonly WeightEntry[]>(queryKey);
      queryClient.setQueryData<readonly WeightEntry[]>(queryKey, (rows = []) =>
        upsertWeightEntryRow(rows, {
          localDate: entry.localDate,
          weightGrams: assertWeightGrams(entry.weightGrams),
        })
      );
      return { previous, userId };
    },
    onError: (_error, _entry, context) => {
      if (!context) {
        return;
      }
      const queryKey = weightEntriesKey(context.userId);
      if (context.previous === undefined) {
        queryClient.removeQueries({ queryKey });
        return;
      }
      queryClient.setQueryData(queryKey, context.previous);
    },
    onSuccess: ({ userId, saved }) => {
      queryClient.setQueryData<readonly WeightEntry[]>(
        weightEntriesKey(userId),
        (rows = []) => upsertWeightEntryRow(rows, saved)
      );
    },
  });
}

export function useDeleteWeight() {
  const queryClient = useQueryClient();
  return useMutation({
    scope: { id: 'weight-entry' },
    mutationFn: async (localDate: string) => {
      const userId = await requireUserId();
      await deleteWeightEntry(localDate, userId);
      return { userId, localDate };
    },
    onMutate: async (localDate) => {
      const userId = await requireUserId();
      const queryKey = weightEntriesKey(userId);
      await queryClient.cancelQueries({ queryKey });
      const previous =
        queryClient.getQueryData<readonly WeightEntry[]>(queryKey);
      queryClient.setQueryData<readonly WeightEntry[]>(queryKey, (rows = []) =>
        removeWeightEntryRow(rows, localDate)
      );
      return { previous, userId };
    },
    onError: (_error, _localDate, context) => {
      if (!context) {
        return;
      }
      const queryKey = weightEntriesKey(context.userId);
      if (context.previous === undefined) {
        queryClient.removeQueries({ queryKey });
        return;
      }
      queryClient.setQueryData(queryKey, context.previous);
    },
    onSettled: (_data, _error, _localDate, context) => {
      if (!context) {
        return;
      }
      void queryClient.invalidateQueries({
        queryKey: weightEntriesKey(context.userId),
      });
    },
  });
}
