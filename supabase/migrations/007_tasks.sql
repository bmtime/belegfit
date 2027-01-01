-- Run once in Supabase: SQL Editor > New query > paste > Run. Safe to run more than once.
-- A queue for long-running work (fit checks, drafts, tailored CVs, model comparisons), so it runs
-- on the server and survives reloading or closing the page.

create table if not exists public.tasks (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade default auth.uid(),
  kind text not null check (kind in ('check', 'draft', 'interview', 'reassess', 'tailor', 'compare-models')),
  label text not null,
  detail text,
  payload jsonb not null default '{}'::jsonb,
  model text,
  status text not null default 'queued' check (status in ('queued', 'running', 'done', 'failed', 'cancelled')),
  job_id uuid references public.jobs (id) on delete set null,
  result jsonb,
  error text,
  attempts integer not null default 0,
  created_at timestamptz not null default now(),
  started_at timestamptz,
  finished_at timestamptz
);

create index if not exists tasks_user_status on public.tasks (user_id, status, created_at);

alter table public.tasks enable row level security;
drop policy if exists "own tasks" on public.tasks;
create policy "own tasks" on public.tasks
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
