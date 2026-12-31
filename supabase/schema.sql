-- Run this once in Supabase: SQL Editor > New query > paste > Run.
-- Every row belongs to one user, and row-level security keeps it private.

create table if not exists public.cv (
  user_id uuid primary key references auth.users (id) on delete cascade default auth.uid(),
  text text not null default '',
  updated_at timestamptz not null default now()
);

create table if not exists public.jobs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade default auth.uid(),
  created_at timestamptz not null default now(),
  ad text not null,
  url text,
  title text,
  company text,
  location text,
  check_result jsonb,            -- requirements, grounded matches, verdict, trace
  agent_verdict text check (agent_verdict in ('apply', 'stretch', 'skip')),
  rule_verdict text check (rule_verdict in ('apply', 'stretch', 'skip')),
  draft_result jsonb,            -- bullets, letter, fact check, trace
  my_verdict text check (my_verdict in ('apply', 'stretch', 'skip')),
  my_reason text,
  status text not null default 'saved'
    check (status in ('saved', 'applied', 'interview', 'rejected', 'offer', 'skipped')),
  model text,
  prompt_version text
);

create index if not exists jobs_user_created on public.jobs (user_id, created_at desc);

alter table public.cv enable row level security;
alter table public.jobs enable row level security;

drop policy if exists "own cv" on public.cv;
create policy "own cv" on public.cv
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "own jobs" on public.jobs;
create policy "own jobs" on public.jobs
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- Later additions live in supabase/migrations/. On a new project, run those files too, in order.
