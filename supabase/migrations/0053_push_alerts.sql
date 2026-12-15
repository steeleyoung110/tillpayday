-- Phone alerts (web push).
--
-- Who gets an alert is decided here, in the database, from the same rules
-- that decide who can read a thing (chat channels, request ownership, your
-- own deadlines). Triggers put alerts in a private queue (push_outbox) that
-- no login can read. The app server drains it with push_claim(), which only
-- works with the server's secret (stored here as a SHA-256 hash; the secret
-- itself lives only in the server's environment), and sends each alert with
-- the app's VAPID key. A browser can never read anyone's queue or anyone
-- else's subscriptions.
--
--   chat message      -> everyone else in that conversation
--   new request       -> the owner
--   request reply     -> the owner (member replies) / the requester (owner replies)
--   deadline warnings -> the deadline's owner, from a daily scheduled run

-- Private: the hash of the server secret. No policies, no grants.
create table public.lodgebook_secrets (
  name    text primary key,
  sha256  text not null check (sha256 ~ '^[0-9a-f]{64}$')
);
alter table public.lodgebook_secrets enable row level security;
revoke all on public.lodgebook_secrets from public, anon, authenticated;

create or replace function public.lodgebook_secret_ok(p_name text, p_secret text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(char_length(p_secret) >= 32, false) and exists (
    select 1 from public.lodgebook_secrets s
    where s.name = p_name and s.sha256 = encode(sha256(convert_to(p_secret, 'UTF8')), 'hex'));
$$;
revoke all on function public.lodgebook_secret_ok(text, text) from public, anon, authenticated;

-- Private queue. No policies, no grants: only the functions below touch it.
create table public.push_outbox (
  id          bigint generated always as identity primary key,
  user_id     uuid not null references auth.users (id) on delete cascade,
  title       text not null,
  body        text not null default '',
  url         text not null default '/',
  tag         text,
  created_at  timestamptz not null default now()
);
create index push_outbox_created_idx on public.push_outbox (created_at);
alter table public.push_outbox enable row level security;
revoke all on public.push_outbox from public, anon, authenticated;

-- Queue one alert, only for people who have turned alerts on somewhere.
create or replace function public.lodgebook_push_enqueue(p_user uuid, p_title text, p_body text, p_url text, p_tag text)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.push_outbox (user_id, title, body, url, tag)
  select p_user, left(p_title, 120), left(coalesce(p_body, ''), 180), p_url, p_tag
  where p_user is not null and exists (select 1 from public.push_subscriptions s where s.user_id = p_user);
$$;
revoke all on function public.lodgebook_push_enqueue(uuid, text, text, text, text) from public, anon, authenticated;

create or replace function public.lodgebook_owners()
returns setof uuid
language sql
stable
security definer
set search_path = ''
as $$
  select r.user_id from public.user_roles r where r.role = 'owner' and r.disabled_at is null;
$$;
revoke all on function public.lodgebook_owners() from public, anon, authenticated;

-- Chat: everyone else in the conversation.
create or replace function public.lodgebook_push_chat()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_preview text;
  v_org     text;
  r         record;
begin
  v_preview := case
    when char_length(trim(new.body)) > 0 then trim(new.body)
    when jsonb_array_length(coalesce(new.attachments, '[]'::jsonb)) > 0 then '📷 Sent a photo or video'
    else '' end;

  if new.dm_member is not null then
    if new.author_role = 'owner' then
      perform public.lodgebook_push_enqueue(new.dm_member, new.author_name || ' (owner)', v_preview,
        '/portal/chat?c=dm:' || new.dm_member, 'chat:dm:' || new.dm_member);
    else
      for r in select o as uid from public.lodgebook_owners() o where o <> new.author_id loop
        perform public.lodgebook_push_enqueue(r.uid, new.author_name, v_preview,
          '/chat?c=dm:' || new.dm_member, 'chat:dm:' || new.dm_member);
      end loop;
    end if;
  else
    v_org := initcap(replace(new.org, '-', ' '));
    for r in select o as uid from public.lodgebook_owners() o where o <> new.author_id loop
      perform public.lodgebook_push_enqueue(r.uid, new.author_name || ' · ' || v_org, v_preview,
        '/chat?c=org:' || new.org, 'chat:org:' || new.org);
    end loop;
    for r in
      select distinct u.user_id as uid from public.user_roles u
      where u.org = new.org and u.role in ('board', 'committee') and u.disabled_at is null and u.user_id <> new.author_id
    loop
      perform public.lodgebook_push_enqueue(r.uid, new.author_name || ' · ' || v_org, v_preview,
        '/portal/chat?c=org:' || new.org, 'chat:org:' || new.org);
    end loop;
  end if;
  return null;
end;
$$;
revoke all on function public.lodgebook_push_chat() from public, anon, authenticated;
create trigger lodgebook_push_chat
  after insert on public.chat_messages
  for each row execute function public.lodgebook_push_chat();

-- New request: the owner.
create or replace function public.lodgebook_push_ticket()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  r record;
begin
  if new.author_role = 'owner' then
    return null;
  end if;
  for r in select o as uid from public.lodgebook_owners() o where o <> new.created_by loop
    perform public.lodgebook_push_enqueue(r.uid,
      case when new.urgency = 'urgent' then '🚨 Urgent repair' when new.category = 'repair' then '🔧 New repair request' else '📨 New request' end,
      new.title || ' — ' || new.author_name, '/tickets/' || new.id, 'ticket:' || new.id);
  end loop;
  return null;
end;
$$;
revoke all on function public.lodgebook_push_ticket() from public, anon, authenticated;
create trigger lodgebook_push_ticket
  after insert on public.tickets
  for each row execute function public.lodgebook_push_ticket();

-- Request replies and status changes.
create or replace function public.lodgebook_push_comment()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  t record;
  r record;
  v_preview text;
begin
  select id, title, created_by into t from public.tickets where id = new.ticket_id;
  if not found then
    return null;
  end if;
  v_preview := case
    when char_length(trim(new.body)) > 0 then trim(new.body)
    when jsonb_array_length(coalesce(new.attachments, '[]'::jsonb)) > 0 then '📷 Added a photo or video'
    else '' end;
  if new.author_role = 'owner' then
    if t.created_by <> new.author_id then
      perform public.lodgebook_push_enqueue(t.created_by,
        case when new.kind = 'status' then 'Update on your request' else 'Reply on your request' end,
        t.title || ': ' || v_preview, '/portal/tickets/' || t.id, 'ticket:' || t.id);
    end if;
  else
    for r in select o as uid from public.lodgebook_owners() o where o <> new.author_id loop
      perform public.lodgebook_push_enqueue(r.uid, 'Reply: ' || t.title, new.author_name || ': ' || v_preview,
        '/tickets/' || t.id, 'ticket:' || t.id);
    end loop;
  end if;
  return null;
end;
$$;
revoke all on function public.lodgebook_push_comment() from public, anon, authenticated;
create trigger lodgebook_push_comment
  after insert on public.ticket_comments
  for each row execute function public.lodgebook_push_comment();

-- Deadline warnings, once a day from the scheduled run: on each reminder
-- day, on the due day, and weekly while overdue. At most once per day.
alter table public.deadlines add column last_alerted_on date;

create or replace function public.push_queue_deadlines(p_secret text, p_today date)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  d record;
  n integer := 0;
  v_days integer;
begin
  if not public.lodgebook_secret_ok('push', p_secret) then
    raise exception 'not allowed';
  end if;
  for d in
    select * from public.deadlines
    where done_at is null and last_alerted_on is distinct from p_today
      and ((due_date - p_today) = any (remind_days) or due_date = p_today
           or (due_date < p_today and (p_today - due_date) % 7 = 1))
    for update
  loop
    v_days := d.due_date - p_today;
    perform public.lodgebook_push_enqueue(d.user_id,
      case when v_days < 0 then '⚠️ Overdue: ' || d.title
           when v_days = 0 then '📅 Due today: ' || d.title
           when v_days = 1 then '📅 Due tomorrow: ' || d.title
           else '📅 Due in ' || v_days || ' days: ' || d.title end,
      initcap(d.category) || ' · ' || to_char(d.due_date, 'Mon FMDD, YYYY'), '/deadlines', 'deadline:' || d.id);
    update public.deadlines set last_alerted_on = p_today where id = d.id;
    n := n + 1;
  end loop;
  return n;
end;
$$;

-- The server drains the queue: claimed alerts are removed and returned with
-- the devices to send them to.
create or replace function public.push_claim(p_secret text, p_limit integer default 200)
returns table (user_id uuid, endpoint text, p256dh text, auth text, title text, body text, url text, tag text)
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.lodgebook_secret_ok('push', p_secret) then
    raise exception 'not allowed';
  end if;
  return query
  with c as (
    delete from public.push_outbox o
    where o.id in (select x.id from public.push_outbox x order by x.created_at limit greatest(1, least(p_limit, 500)) for update skip locked)
    returning o.user_id, o.title, o.body, o.url, o.tag
  )
  select c.user_id, s.endpoint, s.p256dh, s.auth, c.title, c.body, c.url, c.tag
  from c join public.push_subscriptions s on s.user_id = c.user_id;
end;
$$;

-- A device the push service says is gone.
create or replace function public.push_drop_endpoint(p_secret text, p_endpoint text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.lodgebook_secret_ok('push', p_secret) then
    raise exception 'not allowed';
  end if;
  delete from public.push_subscriptions where endpoint = p_endpoint;
end;
$$;

-- Turn alerts on for this device. A device (endpoint) belongs to whoever
-- turned alerts on last, so a shared phone never keeps alerting the
-- previous person.
create or replace function public.push_subscribe(p_endpoint text, p_p256dh text, p_auth text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null then
    raise exception 'Sign in first.';
  end if;
  if p_endpoint !~ '^https://[^\s]+$' or char_length(p_endpoint) > 1000
     or p_p256dh !~ '^[A-Za-z0-9_=-]{40,200}$' or p_auth !~ '^[A-Za-z0-9_=-]{10,100}$' then
    raise exception 'That device can''t receive alerts.';
  end if;
  delete from public.push_subscriptions where endpoint = p_endpoint;
  insert into public.push_subscriptions (user_id, endpoint, p256dh, auth) values (auth.uid(), p_endpoint, p_p256dh, p_auth);
end;
$$;

-- "Send me a test alert" (at most one queued at a time).
create or replace function public.push_test_self()
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null or not exists (select 1 from public.push_subscriptions where user_id = auth.uid()) then
    return false;
  end if;
  if exists (select 1 from public.push_outbox where user_id = auth.uid() and tag = 'test') then
    return true;
  end if;
  perform public.lodgebook_push_enqueue(auth.uid(), '🔔 Alerts are on', 'This is what a Lodgebook alert looks like.', '/', 'test');
  return true;
end;
$$;

-- The three secret-gated functions are callable without a login (the daily
-- scheduled run has none); the secret check inside is what protects them.
revoke all on function public.push_queue_deadlines(text, date) from public;
revoke all on function public.push_claim(text, integer) from public;
revoke all on function public.push_drop_endpoint(text, text) from public;
revoke all on function public.push_subscribe(text, text, text) from public, anon;
revoke all on function public.push_test_self() from public, anon;
grant execute on function public.push_queue_deadlines(text, date) to anon, authenticated;
grant execute on function public.push_claim(text, integer) to anon, authenticated;
grant execute on function public.push_drop_endpoint(text, text) to anon, authenticated;
grant execute on function public.push_subscribe(text, text, text) to authenticated;
grant execute on function public.push_test_self() to authenticated;
