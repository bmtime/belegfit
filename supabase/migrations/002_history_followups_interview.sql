-- Run once in Supabase: SQL Editor > New query > paste > Run.
-- Safe to run more than once.

-- 1. Every model run is kept, so re-running a job no longer loses the old result.
create table if not exists public.runs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade default auth.uid(),
  job_id uuid not null references public.jobs (id) on delete cascade,
  created_at timestamptz not null default now(),
  kind text not null check (kind in ('check', 'draft', 'interview')),
  model text,
  prompt_version text,
  agent_verdict text check (agent_verdict in ('apply', 'stretch', 'skip')),
  total_ms integer,
  result jsonb not null
);

create index if not exists runs_job on public.runs (job_id, created_at desc);

alter table public.runs enable row level security;
drop policy if exists "own runs" on public.runs;
create policy "own runs" on public.runs
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- 2. Follow-ups and interview prep on each job.
alter table public.jobs
  add column if not exists applied_at date,
  add column if not exists follow_up_at date,
  add column if not exists notes text,
  add column if not exists interview_result jsonb;
