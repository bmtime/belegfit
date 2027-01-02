-- Run once in Supabase: SQL Editor > New query > paste > Run. Safe to run more than once.
-- Version history for the Career Master. Every saved change (upload, text edit, a note you add,
-- a ticked CONFIRM point, edited wording rules, a restore) is kept as a numbered version, with a
-- short note of what changed. The database does this in a trigger, so no change can skip it.
-- The last 200 versions are kept.

alter table public.career_master add column if not exists change_note text;

create table if not exists public.career_master_versions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  version integer not null,
  name text,
  text text not null,
  data jsonb not null,
  confirmed text[] not null default '{}',
  change_note text,
  created_at timestamptz not null default now(),
  unique (user_id, version)
);

alter table public.career_master_versions enable row level security;
-- You can read your versions. Only the trigger writes them, so they can't be edited.
drop policy if exists "read own master versions" on public.career_master_versions;
create policy "read own master versions" on public.career_master_versions for select using (auth.uid() = user_id);

create or replace function public.snapshot_career_master() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  next_version integer;
begin
  -- Only real changes count: the consistency report and the note field alone don't make a version.
  if tg_op = 'UPDATE'
     and new.text is not distinct from old.text
     and (new.data - 'consistency') is not distinct from (old.data - 'consistency')
     and new.confirmed is not distinct from old.confirmed
     and new.name is not distinct from old.name then
    new.change_note := null;
    return new;
  end if;
  select coalesce(max(version), 0) + 1 into next_version from public.career_master_versions where user_id = new.user_id;
  insert into public.career_master_versions (user_id, version, name, text, data, confirmed, change_note)
  values (new.user_id, next_version, new.name, new.text, new.data, new.confirmed,
          coalesce(nullif(new.change_note, ''), case when tg_op = 'INSERT' then 'First version' else 'Changed' end));
  delete from public.career_master_versions where user_id = new.user_id and version <= next_version - 200;
  -- The note describes this change only.
  new.change_note := null;
  return new;
end $$;

revoke all on function public.snapshot_career_master() from public, anon, authenticated;

drop trigger if exists career_master_versions on public.career_master;
create trigger career_master_versions before insert or update on public.career_master
  for each row execute function public.snapshot_career_master();

-- Your Master as it is now becomes version 1.
insert into public.career_master_versions (user_id, version, name, text, data, confirmed, change_note, created_at)
select m.user_id, 1, m.name, m.text, m.data, m.confirmed, 'Before version history', m.updated_at
from public.career_master m
where not exists (select 1 from public.career_master_versions v where v.user_id = m.user_id);
