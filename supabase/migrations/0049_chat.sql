-- Phase 13D: chat. Two kinds of conversation, one table:
--
--   group  (org set)        one channel per association, e.g. "innovation-hub".
--                           Readable/writable by that association's active board
--                           and committee members, and the owner. Never tenants,
--                           never another association.
--   direct (dm_member set)  one private conversation between a member and the
--                           owner. Readable/writable by that member and the owner.
--
-- Authors, roles and names are stamped by trigger. Messages can't be edited;
-- an author can delete their own (Undo), the owner can delete any.

create table public.chat_messages (
  id          uuid primary key default gen_random_uuid(),
  org         text check (org is null or org ~ '^[a-z0-9][a-z0-9-]{0,62}$'),
  dm_member   uuid references auth.users (id) on delete cascade,
  author_id   uuid not null default auth.uid() references auth.users (id) on delete cascade,
  author_name text not null default '',
  author_role public.app_role not null default 'tenant',
  body        text not null check (char_length(trim(body)) between 1 and 4000),
  created_at  timestamptz not null default now(),
  constraint chat_messages_one_channel check ((org is null) <> (dm_member is null))
);
create index chat_messages_org_idx on public.chat_messages (org, created_at desc) where org is not null;
create index chat_messages_dm_idx on public.chat_messages (dm_member, created_at desc) where dm_member is not null;

-- Who may read or post in a channel. Shared by the policies and the stamp trigger.
create or replace function public.can_chat(p_org text, p_dm_member uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.is_owner()
      or (p_org is not null and exists (
            select 1 from public.my_portal_scope() s
            where s.role in ('board', 'committee') and s.org = p_org))
      or (p_dm_member is not null and p_dm_member = auth.uid()
          and exists (select 1 from public.my_portal_scope()));
$$;
revoke all on function public.can_chat(text, uuid) from public;
grant execute on function public.can_chat(text, uuid) to authenticated;

create or replace function public.lodgebook_chat_stamp()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_role public.app_role;
begin
  if not public.can_chat(new.org, new.dm_member) then
    raise exception 'You can''t post in this conversation.';
  end if;
  if public.is_owner() then
    v_role := 'owner';
    -- The owner can only open a direct conversation with an actual member.
    if new.dm_member is not null and not exists (
      select 1 from public.user_roles r
      where r.user_id = new.dm_member and r.role in ('tenant', 'board', 'committee')
    ) then
      raise exception 'That person isn''t a Lodgebook member.';
    end if;
  else
    select s.role into v_role from public.my_portal_scope() s;
  end if;
  new.author_id   := auth.uid();
  new.author_role := v_role;
  new.author_name := coalesce(public.lodgebook_display_name(auth.uid()), 'Someone');
  new.created_at  := now();
  new.body        := trim(new.body);
  return new;
end;
$$;
revoke all on function public.lodgebook_chat_stamp() from public, anon, authenticated;
create trigger lodgebook_chat_stamp
  before insert on public.chat_messages
  for each row execute function public.lodgebook_chat_stamp();

alter table public.chat_messages enable row level security;

create policy chat_messages_select on public.chat_messages
  for select to authenticated
  using ((select public.can_chat(org, dm_member)));

create policy chat_messages_insert on public.chat_messages
  for insert to authenticated
  with check (author_id = (select auth.uid()) and (select public.can_chat(org, dm_member)));

create policy chat_messages_delete on public.chat_messages
  for delete to authenticated
  using (
    (select public.is_owner())
    or (author_id = (select auth.uid()) and (select public.can_chat(org, dm_member)))
  );

revoke all on public.chat_messages from anon;
revoke update, truncate on public.chat_messages from authenticated;
grant select, insert, delete on public.chat_messages to authenticated;

-- Read markers, one per person per channel ('org:<org>' or 'dm:<member id>').
create table public.chat_reads (
  user_id      uuid not null default auth.uid() references auth.users (id) on delete cascade,
  channel      text not null check (channel ~ '^(org:[a-z0-9][a-z0-9-]{0,62}|dm:[0-9a-f-]{36})$'),
  last_read_at timestamptz not null default now(),
  primary key (user_id, channel)
);
alter table public.chat_reads enable row level security;
create policy chat_reads_own on public.chat_reads
  for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));
revoke all on public.chat_reads from anon;
grant select, insert, update, delete on public.chat_reads to authenticated;

-- Per-channel unread counts and latest activity for the caller. Security
-- invoker: it only ever counts messages RLS lets the caller see.
create or replace function public.chat_unread()
returns table (channel text, unread bigint, last_at timestamptz)
language sql
stable
security invoker
set search_path = ''
as $$
  select m.ch,
         count(*) filter (where m.author_id <> auth.uid() and m.created_at > coalesce(r.last_read_at, '-infinity'::timestamptz)),
         max(m.created_at)
  from (
    select cm.author_id, cm.created_at,
           case when cm.org is not null then 'org:' || cm.org else 'dm:' || cm.dm_member::text end as ch
    from public.chat_messages cm
  ) m
  left join public.chat_reads r on r.user_id = auth.uid() and r.channel = m.ch
  group by m.ch;
$$;
revoke all on function public.chat_unread() from public, anon;
grant execute on function public.chat_unread() to authenticated;

-- Live updates: Supabase Realtime delivers inserts only to subscribers whose
-- RLS select policy allows the row.
alter publication supabase_realtime add table public.chat_messages;

-- Test hygiene for the live RLS suite (same pattern as tickets).
create or replace function public.rls_probe_delete_my_chat()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare n integer;
begin
  if not exists (select 1 from auth.users where id = auth.uid() and email like '%@tillpayday.local') then
    return 0;
  end if;
  delete from public.chat_messages where author_id = auth.uid();
  delete from public.chat_reads where user_id = auth.uid();
  get diagnostics n = row_count;
  return n;
end;
$$;
revoke all on function public.rls_probe_delete_my_chat() from public, anon;
grant execute on function public.rls_probe_delete_my_chat() to authenticated;
