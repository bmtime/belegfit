-- Run once in Supabase: SQL Editor > New query > paste > Run.
-- Several named CVs per person (e.g. "LinkedIn", "Product Owner", "AI Engineer").
-- Safe to run more than once. Your existing CV is copied in as "Main CV".

create table if not exists public.cvs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade default auth.uid(),
  name text not null,
  text text not null default '',
  is_default boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists cvs_user on public.cvs (user_id, updated_at desc);
-- At most one default CV per person.
create unique index if not exists cvs_one_default on public.cvs (user_id) where is_default;

alter table public.cvs enable row level security;
drop policy if exists "own cvs" on public.cvs;
create policy "own cvs" on public.cvs
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

insert into public.cvs (user_id, name, text, is_default, updated_at)
select cv.user_id, 'Main CV', cv.text, true, cv.updated_at
from public.cv
where cv.text <> ''
  and not exists (select 1 from public.cvs c where c.user_id = cv.user_id);

alter table public.jobs
  add column if not exists cv_id uuid references public.cvs (id) on delete set null,
  add column if not exists cv_name text,
  add column if not exists cv_compare jsonb;
