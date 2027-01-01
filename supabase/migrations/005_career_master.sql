-- Run once in Supabase: SQL Editor > New query > paste > Run.
-- Your private Career Master: the full inventory the role CVs are built from.
-- One per person. Never sent to employers. Safe to run more than once.

create table if not exists public.career_master (
  user_id uuid primary key references auth.users (id) on delete cascade default auth.uid(),
  name text not null default 'Career Master',
  text text not null default '',
  data jsonb not null default '{}'::jsonb,
  confirmed text[] not null default '{}',
  updated_at timestamptz not null default now()
);

alter table public.career_master enable row level security;
drop policy if exists "own master" on public.career_master;
create policy "own master" on public.career_master
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
