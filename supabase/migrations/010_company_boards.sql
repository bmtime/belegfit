-- Run once in Supabase: SQL Editor > New query > paste > Run. Safe to run more than once.
-- Role-first search without a paid aggregator: Belegfit finds the companies that publish their
-- jobs on a public job board system (Greenhouse, Lever, Ashby, SmartRecruiters, Workable, Personio,
-- Recruitee) from Common Crawl's public URL index, checks each board once for jobs in Switzerland,
-- and the daily search reads the boards that have some.

create table if not exists public.company_boards (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade default auth.uid(),
  kind text not null check (kind in ('greenhouse', 'lever', 'ashby', 'smartrecruiters', 'workable', 'personio', 'recruitee')),
  -- The board's name on that system (personio: the full host, e.g. acme.jobs.personio.de).
  board text not null,
  company text,
  -- new: not checked yet; swiss: has jobs in Switzerland (read by the daily search);
  -- none: no Swiss jobs when checked; gone: the board no longer exists; error: couldn't be read;
  -- hidden: you chose not to see this company.
  status text not null default 'new' check (status in ('new', 'swiss', 'none', 'gone', 'error', 'hidden')),
  swiss_jobs integer not null default 0,
  total_jobs integer not null default 0,
  error text,
  checked_at timestamptz,
  discovered_at timestamptz not null default now(),
  unique (user_id, kind, board)
);

create index if not exists company_boards_user_status on public.company_boards (user_id, status, kind, board);

alter table public.company_boards enable row level security;
drop policy if exists "own company boards" on public.company_boards;
create policy "own company boards" on public.company_boards
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- Whether the daily search reads the companies found, and how far finding them has got.
alter table public.saved_searches add column if not exists use_directory boolean not null default true;
alter table public.saved_searches add column if not exists discovery jsonb;

-- The queue can now run company discovery.
alter table public.tasks drop constraint if exists tasks_kind_check;
alter table public.tasks add constraint tasks_kind_check
  check (kind in ('check', 'draft', 'interview', 'reassess', 'tailor', 'compare-models', 'search', 'adjust', 'discover'));
