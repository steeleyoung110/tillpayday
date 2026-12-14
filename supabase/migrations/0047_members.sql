-- Phase 13B — the owner's People page.
--
-- 1. user_roles.disabled_at: removing someone's access must not turn them
--    into a role-less account (that would hand them a personal property log).
--    A disabled role keeps its row; the app signs them out and every
--    role-scoped policy (13C on) requires disabled_at is null.
-- 2. owner_members(): everyone with an account — role, scope, when they
--    joined, when they last signed in, whether they've confirmed their
--    email. auth.users isn't readable through the API, so this is a
--    security-definer read that returns nothing unless the caller is owner.

alter table public.user_roles add column if not exists disabled_at timestamptz;

-- The owner's own row can never be disabled through the API (policies
-- already refuse writes to role = 'owner'); this check makes it structural.
alter table public.user_roles drop constraint if exists user_roles_owner_never_disabled;
alter table public.user_roles add constraint user_roles_owner_never_disabled
  check (role <> 'owner' or disabled_at is null);

create or replace function public.owner_members()
returns table (
  user_id        uuid,
  email          text,
  full_name      text,
  role           public.app_role,
  org            text,
  lease_id       uuid,
  unit_id        uuid,
  disabled_at    timestamptz,
  joined_at      timestamptz,
  confirmed_at   timestamptz,
  last_sign_in_at timestamptz
)
language sql
stable
security definer
set search_path = ''
as $$
  select u.id, u.email::text, nullif(u.raw_user_meta_data ->> 'full_name', ''),
         r.role, r.org, r.lease_id, r.unit_id, r.disabled_at,
         u.created_at, u.email_confirmed_at, u.last_sign_in_at
  from auth.users u
  left join public.user_roles r on r.user_id = u.id
  where public.is_owner()
  order by (r.role = 'owner') desc nulls last, u.created_at desc;
$$;
revoke all on function public.owner_members() from public, anon;
grant execute on function public.owner_members() to authenticated;
