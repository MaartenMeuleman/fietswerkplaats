-- Fietswerkplaats: one table holds every document (bikes, settings, orders, sync state, ride log).
-- Run this once in Supabase: SQL Editor > New query > paste > Run.
create table if not exists public.docs (
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  coll text not null check (coll in ('garage', 'log')),
  id text not null check (length(id) between 1 and 200),
  data jsonb not null,
  updated_at timestamptz not null default now(),
  primary key (user_id, coll, id)
);

-- Newer Supabase projects no longer grant table access to the API roles automatically.
grant usage on schema public to authenticated, service_role;
grant select, insert, update, delete on public.docs to authenticated;
grant all on public.docs to service_role;

alter table public.docs enable row level security;

drop policy if exists "own docs" on public.docs;
create policy "own docs" on public.docs
  for all to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());
