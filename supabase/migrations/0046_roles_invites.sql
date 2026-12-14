-- Phase 13B — roles, invites, and invite-only sign-up.
--
-- Lodgebook grows from one person's tool into a platform with HOA board
-- members, committee members, and tenants. The rule that matters most:
-- those roles get ZERO read access to the owner's personal data. Every
-- existing table already limits reads to auth.uid() = user_id, so a new
-- account sees none of anyone else's rows. This migration:
--
--   1. user_roles      — who is owner / board / committee / tenant, plus scope.
--   2. invites         — owner-created, one-time, email-bound, hashed codes.
--   3. access_requests — the "let me in" list from the sign-in page.
--   4. A trigger on auth.users that refuses every new account without a valid
--      invite (sign-up is closed even to someone calling the auth API
--      directly), and assigns the invite's role the moment the account exists.
--   5. Removes the budget-era "partner sharing" read policies — the last
--      path by which another account could read the owner's rows.

-- ---------------------------------------------------------------------------
-- ROLES
-- ---------------------------------------------------------------------------
do $$ begin
  create type public.app_role as enum ('owner', 'board', 'committee', 'tenant');
exception when duplicate_object then null; end $$;

create table if not exists public.user_roles (
  user_id    uuid primary key references auth.users (id) on delete cascade,
  role       public.app_role not null,
  -- board/committee: which association, e.g. 'eastern-inn'
  org        text check (org is null or org ~ '^[a-z0-9][a-z0-9-]{0,62}$'),
  -- tenant: optionally tied to a lease and/or unit
  lease_id   uuid references public.leases (id) on delete set null,
  unit_id    uuid references public.units (id) on delete set null,
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  constraint user_roles_scope_fits_role check (
    (role = 'owner' and org is null and lease_id is null and unit_id is null)
    or (role in ('board', 'committee') and org is not null and lease_id is null and unit_id is null)
    or (role = 'tenant' and org is null)
  )
);

-- Security definer so policies can ask "is the caller the owner?" without
-- recursing through user_roles' own RLS. Callable by anon (always false).
create or replace function public.is_owner()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.user_roles
    where user_id = auth.uid() and role = 'owner'
  );
$$;
revoke all on function public.is_owner() from public;
grant execute on function public.is_owner() to anon, authenticated;

alter table public.user_roles enable row level security;

drop policy if exists user_roles_select on public.user_roles;
create policy user_roles_select on public.user_roles
  for select using (user_id = (select auth.uid()) or (select public.is_owner()));

-- Only the owner writes roles, and never the 'owner' role itself: owners are
-- made by migration only, so no session — even the owner's — can mint one.
drop policy if exists user_roles_insert on public.user_roles;
create policy user_roles_insert on public.user_roles
  for insert with check ((select public.is_owner()) and role <> 'owner');

drop policy if exists user_roles_update on public.user_roles;
create policy user_roles_update on public.user_roles
  for update using ((select public.is_owner()) and role <> 'owner')
  with check ((select public.is_owner()) and role <> 'owner');

drop policy if exists user_roles_delete on public.user_roles;
create policy user_roles_delete on public.user_roles
  for delete using ((select public.is_owner()) and role <> 'owner');

-- ---------------------------------------------------------------------------
-- ACCESS REQUESTS — written only through request_access() below.
-- ---------------------------------------------------------------------------
create table if not exists public.access_requests (
  id         uuid primary key default gen_random_uuid(),
  email      text not null unique
             check (email = lower(email) and email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' and char_length(email) <= 254),
  name       text check (name is null or char_length(name) <= 80),
  note       text check (note is null or char_length(note) <= 500),
  status     text not null default 'pending' check (status in ('pending', 'invited', 'dismissed')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.access_requests enable row level security;

drop policy if exists access_requests_owner on public.access_requests;
create policy access_requests_owner on public.access_requests
  for all using ((select public.is_owner())) with check ((select public.is_owner()));

/**
 * Anyone (signed out included) can ask for access. Says nothing about
 * whether the email was already on the list. A global hourly cap keeps a
 * bot from flooding the table.
 */
create or replace function public.request_access(p_email text, p_name text, p_note text)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_email text := lower(trim(coalesce(p_email, '')));
  v_name  text := nullif(left(trim(coalesce(p_name, '')), 80), '');
  v_note  text := nullif(left(trim(coalesce(p_note, '')), 500), '');
begin
  if v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' or char_length(v_email) > 254 then
    raise exception 'Please enter a valid email address.' using errcode = '22023';
  end if;
  if (select count(*) from public.access_requests
      where updated_at > now() - interval '1 hour') >= 30 then
    raise exception 'Too many requests right now — try again in an hour.' using errcode = '53400';
  end if;
  insert into public.access_requests (email, name, note)
  values (v_email, v_name, v_note)
  on conflict (email) do update
    set name = coalesce(excluded.name, public.access_requests.name),
        note = coalesce(excluded.note, public.access_requests.note),
        updated_at = now()
    where public.access_requests.status = 'pending';
end;
$$;
revoke all on function public.request_access(text, text, text) from public;
grant execute on function public.request_access(text, text, text) to anon, authenticated;

-- ---------------------------------------------------------------------------
-- INVITES — the code is shown to the owner once; only its SHA-256 is stored.
-- ---------------------------------------------------------------------------
create table if not exists public.invites (
  id          uuid primary key default gen_random_uuid(),
  email       text not null
              check (email = lower(email) and email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' and char_length(email) <= 254),
  role        public.app_role not null check (role <> 'owner'),
  org         text check (org is null or org ~ '^[a-z0-9][a-z0-9-]{0,62}$'),
  lease_id    uuid references public.leases (id) on delete set null,
  unit_id     uuid references public.units (id) on delete set null,
  token_hash  text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  request_id  uuid references public.access_requests (id) on delete set null,
  created_by  uuid not null default auth.uid() references auth.users (id) on delete cascade,
  created_at  timestamptz not null default now(),
  expires_at  timestamptz not null default now() + interval '14 days',
  accepted_at timestamptz,
  accepted_by uuid references auth.users (id) on delete set null,
  revoked_at  timestamptz,
  constraint invites_scope_fits_role check (
    (role in ('board', 'committee') and org is not null and lease_id is null and unit_id is null)
    or (role = 'tenant' and org is null)
  )
);

create index if not exists invites_email_idx on public.invites (email);

alter table public.invites enable row level security;

drop policy if exists invites_owner on public.invites;
create policy invites_owner on public.invites
  for all using ((select public.is_owner())) with check ((select public.is_owner()));

/**
 * What the /join page shows before sign-up: the invite's email and role, if
 * the code is live. Holding the code is the permission to see this.
 */
create or replace function public.check_invite(p_code text)
returns table (email text, role public.app_role, org text)
language sql
stable
security definer
set search_path = ''
as $$
  select i.email, i.role, i.org
  from public.invites i
  where i.token_hash = encode(sha256(convert_to(coalesce(p_code, ''), 'UTF8')), 'hex')
    and i.accepted_at is null
    and i.revoked_at is null
    and i.expires_at > now();
$$;
revoke all on function public.check_invite(text) from public;
grant execute on function public.check_invite(text) to anon, authenticated;

-- ---------------------------------------------------------------------------
-- THE GATE — no invite, no account.
-- ---------------------------------------------------------------------------
create or replace function public.gate_signup()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_code text := new.raw_user_meta_data ->> 'invite_code';
  v_inv  public.invites;
begin
  if coalesce(v_code, '') = '' then
    raise exception 'Lodgebook is invite-only.' using errcode = '42501';
  end if;

  select * into v_inv
  from public.invites
  where token_hash = encode(sha256(convert_to(v_code, 'UTF8')), 'hex')
    and accepted_at is null
    and revoked_at is null
    and expires_at > now()
  for update;

  if not found or v_inv.email <> lower(new.email) then
    raise exception 'Invite is invalid, expired, or for a different email.' using errcode = '42501';
  end if;

  -- Never keep the secret; leave only the (non-secret) invite id for the
  -- after-insert step. Any invite_id a caller tried to smuggle in is replaced.
  new.raw_user_meta_data :=
    (coalesce(new.raw_user_meta_data, '{}'::jsonb) - 'invite_code' - 'invite_id')
    || jsonb_build_object('invite_id', v_inv.id);
  return new;
end;
$$;

create or replace function public.apply_invite()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id  uuid := nullif(new.raw_user_meta_data ->> 'invite_id', '')::uuid;
  v_inv public.invites;
begin
  if v_id is null then
    return new;
  end if;
  update public.invites
     set accepted_at = now(), accepted_by = new.id
   where id = v_id and accepted_at is null and revoked_at is null
  returning * into v_inv;
  if not found then
    raise exception 'Invite was already used.' using errcode = '42501';
  end if;
  insert into public.user_roles (user_id, role, org, lease_id, unit_id, created_by)
  values (new.id, v_inv.role, v_inv.org, v_inv.lease_id, v_inv.unit_id, v_inv.created_by);
  return new;
end;
$$;

revoke all on function public.gate_signup() from public, anon, authenticated;
revoke all on function public.apply_invite() from public, anon, authenticated;

drop trigger if exists lodgebook_gate_signup on auth.users;
create trigger lodgebook_gate_signup
  before insert on auth.users
  for each row execute function public.gate_signup();

drop trigger if exists lodgebook_apply_invite on auth.users;
create trigger lodgebook_apply_invite
  after insert on auth.users
  for each row execute function public.apply_invite();

-- ---------------------------------------------------------------------------
-- OWNER — Steele's account.
-- ---------------------------------------------------------------------------
insert into public.user_roles (user_id, role)
select id, 'owner' from auth.users where email = 'steele.young110@gmail.com'
on conflict (user_id) do nothing;

-- ---------------------------------------------------------------------------
-- CLOSE THE BUDGET-ERA SHARING PATHS. Budgeting is retired; its "partner"
-- policies let any email listed in shared_access read (and for expenses,
-- write) the owner's rows. shared_access is empty today — remove the door.
-- ---------------------------------------------------------------------------
drop policy if exists assets_shared_select on public.assets;
drop policy if exists buckets_shared_select on public.buckets;
drop policy if exists celebrated_paydays_shared_select on public.celebrated_paydays;
drop policy if exists expenses_shared_select on public.expenses;
drop policy if exists expenses_partner_insert on public.expenses;
drop policy if exists expenses_partner_delete on public.expenses;
drop policy if exists goals_shared_select on public.goals;
drop policy if exists income_entries_shared_select on public.income_entries;
drop policy if exists income_sources_shared_select on public.income_sources;
drop policy if exists liabilities_shared_select on public.liabilities;
drop policy if exists net_worth_snapshots_shared_select on public.net_worth_snapshots;
drop policy if exists transfers_shared_select on public.transfers;
drop policy if exists whatif_items_shared_select on public.whatif_items;

-- The calendar feed's route was deleted with budgeting; nobody should be
-- able to call it anonymously any more.
revoke execute on function public.calendar_feed(uuid) from anon, authenticated, public;

-- Announcements were a budget-era broadcast (no code uses them; the table is
-- empty). They were readable by every signed-in account; now admins only, so
-- the new roles read zero rows from every pre-existing table, no exceptions.
drop policy if exists announcements_select on public.announcements;
create policy announcements_select on public.announcements
  for select using ((select public.is_admin()));

-- ---------------------------------------------------------------------------
-- TABLE INVENTORY — lets the RLS test suite fail loudly when a new table or
-- view appears that it hasn't classified (and therefore hasn't attacked).
-- Names only; no data. Signed-in callers only.
-- ---------------------------------------------------------------------------
create or replace function public.rls_table_inventory()
returns table (table_name text, kind text, rls_enabled boolean)
language sql
stable
security definer
set search_path = ''
as $$
  select c.relname::text,
         case c.relkind when 'r' then 'table' when 'p' then 'table'
                        when 'v' then 'view' when 'm' then 'matview' end,
         c.relrowsecurity
  from pg_catalog.pg_class c
  join pg_catalog.pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public' and c.relkind in ('r', 'p', 'v', 'm')
  order by 1;
$$;
revoke all on function public.rls_table_inventory() from public, anon;
grant execute on function public.rls_table_inventory() to authenticated;
