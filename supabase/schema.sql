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

-- Documents (purchase receipts, warranty papers): a private storage bucket, one folder per account.
insert into storage.buckets (id, name, public, file_size_limit)
values ('documenten', 'documenten', false, 26214400)
on conflict (id) do nothing;

drop policy if exists "own documents read" on storage.objects;
drop policy if exists "own documents write" on storage.objects;
drop policy if exists "own documents delete" on storage.objects;
create policy "own documents read" on storage.objects for select to authenticated
  using (bucket_id = 'documenten' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "own documents write" on storage.objects for insert to authenticated
  with check (bucket_id = 'documenten' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "own documents delete" on storage.objects for delete to authenticated
  using (bucket_id = 'documenten' and (storage.foldername(name))[1] = auth.uid()::text);
