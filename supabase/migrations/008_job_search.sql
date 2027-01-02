-- Run once in Supabase: SQL Editor > New query > paste > Run. Safe to run more than once.
-- Job search: a saved search (what to look for, which employers' job boards to read) and the
-- jobs it found, so each ad is shown once and dismissed ones don't come back.
-- Also lets the queue run a search and the Adjust preview as tasks.

create table if not exists public.saved_searches (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade default auth.uid(),
  name text not null default 'My search',
  -- A job's title must contain one of these (any case). Empty: every title.
  keywords text[] not null default '{}',
  -- A job whose title contains one of these is left out.
  exclude text[] not null default '{}',
  -- The location must contain one of these. Empty: anywhere.
  places text[] not null default '{}',
  remote_ok boolean not null default true,
  -- Ad languages to keep, as ISO codes. Empty: any language.
  languages text[] not null default '{en}',
  -- The job boards to read: [{ "kind": "greenhouse" | "lever" | "ashby" | "workday", "board": "...", "company": "..." }]
  sources jsonb not null default '[]'::jsonb,
  -- How many new jobs a day get a full fit check by themselves.
  daily_checks integer not null default 5 check (daily_checks between 0 and 20),
  last_run_at timestamptz,
  last_run jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.found_jobs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade default auth.uid(),
  search_id uuid references public.saved_searches (id) on delete cascade,
  source text not null,
  source_id text not null,
  company text,
  title text not null,
  location text,
  url text,
  posted_at timestamptz,
  ad text,
  language text,
  score real,
  reasons jsonb,
  status text not null default 'new' check (status in ('new', 'checking', 'saved', 'dismissed')),
  job_id uuid references public.jobs (id) on delete set null,
  first_seen_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  unique (user_id, source, source_id)
);

create index if not exists found_jobs_user_status on public.found_jobs (user_id, status, first_seen_at desc);

alter table public.saved_searches enable row level security;
alter table public.found_jobs enable row level security;
drop policy if exists "own searches" on public.saved_searches;
create policy "own searches" on public.saved_searches
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
drop policy if exists "own found jobs" on public.found_jobs;
create policy "own found jobs" on public.found_jobs
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- The queue can now run a job search and the Adjust preview.
alter table public.tasks drop constraint if exists tasks_kind_check;
alter table public.tasks add constraint tasks_kind_check
  check (kind in ('check', 'draft', 'interview', 'reassess', 'tailor', 'compare-models', 'search', 'adjust'));
