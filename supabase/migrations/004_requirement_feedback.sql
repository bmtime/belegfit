-- Run once in Supabase: SQL Editor > New query > paste > Run.
-- Your notes and corrections on each requirement of a fit report. Safe to run more than once.
alter table public.jobs
  add column if not exists feedback jsonb;
