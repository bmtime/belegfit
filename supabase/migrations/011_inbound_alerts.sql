-- Run once in Supabase: SQL Editor > New query > paste > Run. Safe to run more than once.
-- Job alert emails sent in by a small Google Apps Script in your Gmail account. The script
-- carries a secret key; only a hash of it is stored here. Emails wait in inbound_emails until you
-- open Belegfit, which reads their jobs into the Job inbox (as you, with the model).

create table if not exists public.inbound_keys (
  user_id uuid primary key references auth.users (id) on delete cascade default auth.uid(),
  key_hash text not null unique,
  created_at timestamptz not null default now(),
  last_used_at timestamptz
);

create table if not exists public.inbound_emails (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  message_id text not null,
  sender text,
  subject text,
  sent_at timestamptz,
  html text,
  body_text text,
  status text not null default 'new' check (status in ('new', 'done', 'error')),
  result jsonb,
  received_at timestamptz not null default now(),
  unique (user_id, message_id)
);
create index if not exists inbound_emails_user_status on public.inbound_emails (user_id, status, received_at);

alter table public.inbound_keys enable row level security;
alter table public.inbound_emails enable row level security;
drop policy if exists "own inbound key" on public.inbound_keys;
create policy "own inbound key" on public.inbound_keys
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
drop policy if exists "own inbound emails" on public.inbound_emails;
create policy "own inbound emails" on public.inbound_emails
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- The only way in without a sign-in: the hash of a key, one email at a time, at most 300 a day.
create or replace function public.submit_alert_email(p_key_hash text, p_message_id text, p_sender text, p_subject text, p_sent_at timestamptz, p_html text, p_text text)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  uid uuid;
  today integer;
begin
  select user_id into uid from public.inbound_keys where key_hash = p_key_hash;
  if uid is null then
    return 'unknown key';
  end if;
  select count(*) into today from public.inbound_emails where user_id = uid and received_at > now() - interval '1 day';
  if today >= 300 then
    return 'too many today';
  end if;
  insert into public.inbound_emails (user_id, message_id, sender, subject, sent_at, html, body_text)
  values (uid, left(p_message_id, 200), left(p_sender, 300), left(p_subject, 500), p_sent_at, left(p_html, 1500000), left(p_text, 300000))
  on conflict (user_id, message_id) do nothing;
  update public.inbound_keys set last_used_at = now() where user_id = uid;
  return 'ok';
end;
$$;

revoke all on function public.submit_alert_email(text, text, text, text, timestamptz, text, text) from public;
grant execute on function public.submit_alert_email(text, text, text, text, timestamptz, text, text) to anon, authenticated;
