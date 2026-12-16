-- Daily weight entries (ARK-51). One row per user per local calendar day.
-- local_date is sent by the client and is never derived from logged_at (ADR 7).
-- The composite primary key makes setting a day's weight a naturally idempotent
-- upsert: no client operation id (ADR 8) and no Postgres RPC (ADR 4).
-- Remote databases do not auto-grant Data API roles, so revoke anon and PUBLIC
-- and grant least-privilege DML to authenticated (ADR 2).

create table public.weight_entries (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  local_date date not null,
  weight_grams integer not null check (weight_grams between 10000 and 500000),
  logged_at timestamptz not null default now(),
  primary key (user_id, local_date)
);

alter table public.weight_entries enable row level security;

create policy "Users can select their own weight entries"
  on public.weight_entries
  for select
  to authenticated
  using (auth.uid() is not null and auth.uid() = user_id);

create policy "Users can insert their own weight entries"
  on public.weight_entries
  for insert
  to authenticated
  with check (auth.uid() is not null and auth.uid() = user_id);

create policy "Users can update their own weight entries"
  on public.weight_entries
  for update
  to authenticated
  using (auth.uid() is not null and auth.uid() = user_id)
  with check (auth.uid() is not null and auth.uid() = user_id);

create policy "Users can delete their own weight entries"
  on public.weight_entries
  for delete
  to authenticated
  using (auth.uid() is not null and auth.uid() = user_id);

revoke all on table public.weight_entries from PUBLIC;
revoke all on table public.weight_entries from anon;
revoke all on table public.weight_entries from authenticated;

grant select, insert, update, delete on table public.weight_entries to authenticated;
