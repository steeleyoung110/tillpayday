-- Phase 13C: tickets (requests & issues) and their comments.
--
-- Who sees what (enforced here, not in the app):
--   owner      every ticket and comment; the only role that can change status.
--   tenant     only tickets they opened, and those tickets' comments.
--   board /    every ticket opened by a board or committee member of the SAME
--   committee  org (associations share their list); never tenants' tickets.
--   anyone     else (no role, removed member, anon): nothing.
--
-- Clients may only send title / body / category / urgency. Who opened it, the
-- role, org, unit, status and timestamps are stamped by triggers from the
-- caller's user_roles row, so a portal user cannot forge scope.

-- The caller's active portal scope. Security definer so policies don't recurse
-- through user_roles' own RLS; returns no row for owners, removed members,
-- people without a role, and anon.
create or replace function public.my_portal_scope()
returns table (role public.app_role, org text, unit_id uuid)
language sql
stable
security definer
set search_path = ''
as $$
  select r.role, r.org, r.unit_id
  from public.user_roles r
  where r.user_id = auth.uid()
    and r.role in ('tenant', 'board', 'committee')
    and r.disabled_at is null;
$$;
revoke all on function public.my_portal_scope() from public;
grant execute on function public.my_portal_scope() to authenticated;

-- Display name for a user: their full name, else the part of their email
-- before the @. Used to stamp authors so portal users never need to read
-- anybody's account row.
create or replace function public.lodgebook_display_name(p_user uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    nullif(trim(u.raw_user_meta_data ->> 'full_name'), ''),
    split_part(u.email, '@', 1),
    'Someone'
  )
  from auth.users u where u.id = p_user;
$$;
revoke all on function public.lodgebook_display_name(uuid) from public;

create table public.tickets (
  id               uuid primary key default gen_random_uuid(),
  created_by       uuid not null default auth.uid() references auth.users (id) on delete cascade,
  author_name      text not null default '',
  author_role      public.app_role not null default 'tenant',
  org              text,
  unit_id          uuid references public.units (id) on delete set null,
  title            text not null check (char_length(trim(title)) between 1 and 140),
  body             text not null default '' check (char_length(body) <= 5000),
  category         text not null default 'repair'
                     check (category in ('repair', 'question', 'complaint', 'idea', 'other')),
  urgency          text not null default 'normal' check (urgency in ('normal', 'urgent')),
  status           text not null default 'open'
                     check (status in ('open', 'in_progress', 'waiting', 'resolved', 'closed')),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  last_activity_at timestamptz not null default now(),
  last_activity_by uuid,
  owner_seen_at    timestamptz,
  resolved_at      timestamptz
);
create index tickets_created_by_idx on public.tickets (created_by);
create index tickets_org_idx on public.tickets (org) where org is not null;
create index tickets_activity_idx on public.tickets (last_activity_at desc);

create table public.ticket_comments (
  id          uuid primary key default gen_random_uuid(),
  ticket_id   uuid not null references public.tickets (id) on delete cascade,
  author_id   uuid not null default auth.uid() references auth.users (id) on delete cascade,
  author_name text not null default '',
  author_role public.app_role not null default 'tenant',
  kind        text not null default 'comment' check (kind in ('comment', 'status')),
  body        text not null check (char_length(trim(body)) between 1 and 5000),
  created_at  timestamptz not null default now()
);
create index ticket_comments_ticket_idx on public.ticket_comments (ticket_id, created_at);

-- Stamp scope on new tickets from the caller's role row. Anyone without an
-- active portal role (other than the owner) is refused here as well as by RLS.
create or replace function public.lodgebook_ticket_stamp()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_role public.app_role;
  v_org  text;
  v_unit uuid;
begin
  select s.role, s.org, s.unit_id into v_role, v_org, v_unit from public.my_portal_scope() s;
  if v_role is null then
    if public.is_owner() then
      v_role := 'owner';
    else
      raise exception 'Only Lodgebook members can open requests.';
    end if;
  end if;
  new.created_by       := auth.uid();
  new.author_role      := v_role;
  new.author_name      := coalesce(public.lodgebook_display_name(auth.uid()), 'Someone');
  new.org              := case when v_role in ('board', 'committee') then v_org else null end;
  new.unit_id          := case when v_role = 'tenant' then v_unit when v_role = 'owner' then new.unit_id else null end;
  new.status           := 'open';
  new.created_at       := now();
  new.updated_at       := now();
  new.last_activity_at := now();
  new.last_activity_by := auth.uid();
  new.owner_seen_at    := case when v_role = 'owner' then now() else null end;
  new.resolved_at      := null;
  new.title            := trim(new.title);
  return new;
end;
$$;
create trigger lodgebook_ticket_stamp
  before insert on public.tickets
  for each row execute function public.lodgebook_ticket_stamp();

-- Owner updates: only status and owner_seen_at may change; resolved_at and
-- updated_at follow status.
create or replace function public.lodgebook_ticket_update()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.created_by is distinct from old.created_by
     or new.author_name is distinct from old.author_name
     or new.author_role is distinct from old.author_role
     or new.org is distinct from old.org
     or new.title is distinct from old.title
     or new.body is distinct from old.body
     or new.category is distinct from old.category
     or new.urgency is distinct from old.urgency
     or new.created_at is distinct from old.created_at then
    raise exception 'Only a request''s status can be changed.';
  end if;
  if new.status is distinct from old.status then
    new.updated_at := now();
    new.resolved_at := case when new.status in ('resolved', 'closed') then coalesce(old.resolved_at, now()) else null end;
  end if;
  return new;
end;
$$;
create trigger lodgebook_ticket_update
  before update on public.tickets
  for each row execute function public.lodgebook_ticket_update();

-- Stamp comment authors and bump the ticket's activity (the owner's inbox
-- badge counts tickets with activity by someone else since owner_seen_at).
create or replace function public.lodgebook_comment_stamp()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_role public.app_role;
begin
  select s.role into v_role from public.my_portal_scope() s;
  if v_role is null then
    if public.is_owner() then
      v_role := 'owner';
    else
      raise exception 'Only Lodgebook members can comment.';
    end if;
  end if;
  if new.kind = 'status' and v_role <> 'owner' then
    raise exception 'Only the owner records status changes.';
  end if;
  new.author_id   := auth.uid();
  new.author_role := v_role;
  new.author_name := coalesce(public.lodgebook_display_name(auth.uid()), 'Someone');
  new.created_at  := now();
  new.body        := trim(new.body);
  return new;
end;
$$;
create trigger lodgebook_comment_stamp
  before insert on public.ticket_comments
  for each row execute function public.lodgebook_comment_stamp();

create or replace function public.lodgebook_comment_bump()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.tickets
     set last_activity_at = new.created_at,
         last_activity_by = new.author_id,
         owner_seen_at = case when new.author_role = 'owner' then new.created_at else owner_seen_at end
   where id = new.ticket_id;
  return new;
end;
$$;
create trigger lodgebook_comment_bump
  after insert on public.ticket_comments
  for each row execute function public.lodgebook_comment_bump();

revoke all on function public.lodgebook_ticket_stamp() from public, anon, authenticated;
revoke all on function public.lodgebook_ticket_update() from public, anon, authenticated;
revoke all on function public.lodgebook_comment_stamp() from public, anon, authenticated;
revoke all on function public.lodgebook_comment_bump() from public, anon, authenticated;

-- Can the caller see this ticket? One definition shared by both tables.
create or replace function public.can_see_ticket(p_created_by uuid, p_author_role public.app_role, p_org text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.is_owner()
      or (p_created_by = auth.uid() and exists (select 1 from public.my_portal_scope()))
      or (
        p_org is not null
        and p_author_role in ('board', 'committee')
        and exists (
          select 1 from public.my_portal_scope() s
          where s.role in ('board', 'committee') and s.org = p_org
        )
      );
$$;
revoke all on function public.can_see_ticket(uuid, public.app_role, text) from public;
grant execute on function public.can_see_ticket(uuid, public.app_role, text) to authenticated;

alter table public.tickets enable row level security;
alter table public.ticket_comments enable row level security;

create policy tickets_select on public.tickets
  for select to authenticated
  using ((select public.can_see_ticket(created_by, author_role, org)));

create policy tickets_insert on public.tickets
  for insert to authenticated
  with check (
    created_by = (select auth.uid())
    and ((select public.is_owner()) or exists (select 1 from public.my_portal_scope()))
  );

create policy tickets_update on public.tickets
  for update to authenticated
  using ((select public.is_owner()))
  with check ((select public.is_owner()));

create policy tickets_delete on public.tickets
  for delete to authenticated
  using ((select public.is_owner()));

create policy ticket_comments_select on public.ticket_comments
  for select to authenticated
  using (exists (select 1 from public.tickets t where t.id = ticket_id));

create policy ticket_comments_insert on public.ticket_comments
  for insert to authenticated
  with check (
    author_id = (select auth.uid())
    and exists (
      select 1 from public.tickets t
      where t.id = ticket_id
        and ((select public.is_owner()) or t.status <> 'closed')
    )
  );

create policy ticket_comments_delete on public.ticket_comments
  for delete to authenticated
  using ((select public.is_owner()));

revoke all on public.tickets, public.ticket_comments from anon;
grant select, insert, update, delete on public.tickets to authenticated;
grant select, insert, delete on public.ticket_comments to authenticated;

-- 13B follow-up: GoTrue writes the sign-up metadata back onto the account,
-- so a spent invite code lingered in raw_user_meta_data. Strip it on every
-- write and clear the ones already stored.
create or replace function public.lodgebook_strip_invite_code()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.raw_user_meta_data ? 'invite_code' then
    new.raw_user_meta_data := new.raw_user_meta_data - 'invite_code';
  end if;
  return new;
end;
$$;
revoke all on function public.lodgebook_strip_invite_code() from public, anon, authenticated;
create trigger lodgebook_strip_invite_code
  before update on auth.users
  for each row execute function public.lodgebook_strip_invite_code();

update auth.users
   set raw_user_meta_data = raw_user_meta_data - 'invite_code'
 where raw_user_meta_data ? 'invite_code';

-- Test hygiene: the live RLS suite opens tickets as the seeded probe accounts
-- (@tillpayday.local), which can't delete tickets. This lets ONLY those
-- accounts clear their own afterwards; for anyone else it deletes nothing.
create or replace function public.rls_probe_delete_my_tickets()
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
  delete from public.tickets where created_by = auth.uid();
  get diagnostics n = row_count;
  return n;
end;
$$;
revoke all on function public.rls_probe_delete_my_tickets() from public, anon;
grant execute on function public.rls_probe_delete_my_tickets() to authenticated;
