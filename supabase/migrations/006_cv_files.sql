-- Run once in Supabase: SQL Editor > New query > paste > Run.
-- Keeps the original file of each CV you upload (PDF or Word), so you can open it again.
-- Files are private: each person can only read and change files in their own folder.
-- Safe to run more than once.

insert into storage.buckets (id, name, public)
values ('cv-files', 'cv-files', false)
on conflict (id) do nothing;

drop policy if exists "own cv files: read" on storage.objects;
drop policy if exists "own cv files: add" on storage.objects;
drop policy if exists "own cv files: change" on storage.objects;
drop policy if exists "own cv files: delete" on storage.objects;

create policy "own cv files: read" on storage.objects for select
  using (bucket_id = 'cv-files' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "own cv files: add" on storage.objects for insert
  with check (bucket_id = 'cv-files' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "own cv files: change" on storage.objects for update
  using (bucket_id = 'cv-files' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "own cv files: delete" on storage.objects for delete
  using (bucket_id = 'cv-files' and (storage.foldername(name))[1] = auth.uid()::text);

alter table public.cvs
  add column if not exists file_path text,
  add column if not exists file_name text,
  add column if not exists file_type text;
