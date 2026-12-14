-- Seeds the three role test accounts used by src/lib/rlsRoles.test.ts.
-- Run once (SQL editor or MCP) AFTER 0046_roles_invites.sql. Idempotent.
--
-- Each account is created the way a real invitee's is: an invite row, then an
-- auth.users insert carrying the invite code — so the sign-up gate and the
-- role-assignment trigger run for real. They own no data, belong to a
-- made-up association ('rls-probe'), and exist only to be attacked by tests.
do $$
declare
  v_owner uuid := (select id from auth.users where email = 'steele.young110@gmail.com');
  v_pw    text := 'RLS-probe-9f2e7c41!';
  r       record;
  v_id    uuid;
begin
  if v_owner is null then raise exception 'owner account not found'; end if;

  for r in
    select * from (values
      ('rls-test-tenant@tillpayday.local',    'tenant'::public.app_role,    null::text,  'rls-seed-tenant-code-0001'),
      ('rls-test-board@tillpayday.local',     'board'::public.app_role,     'rls-probe', 'rls-seed-board-code-00001'),
      ('rls-test-committee@tillpayday.local', 'committee'::public.app_role, 'rls-probe', 'rls-seed-committee-code-1')
    ) as t(email, role, org, code)
  loop
    continue when exists (select 1 from auth.users where email = r.email);

    insert into public.invites (email, role, org, token_hash, created_by)
    values (r.email, r.role, r.org,
            encode(sha256(convert_to(r.code, 'UTF8')), 'hex'), v_owner)
    on conflict (token_hash) do nothing;

    v_id := gen_random_uuid();
    insert into auth.users (
      instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
      raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
      confirmation_token, email_change, email_change_token_new, recovery_token
    ) values (
      '00000000-0000-0000-0000-000000000000', v_id, 'authenticated', 'authenticated',
      r.email, extensions.crypt(v_pw, extensions.gen_salt('bf')), now(),
      '{"provider":"email","providers":["email"]}'::jsonb,
      jsonb_build_object('invite_code', r.code, 'full_name', 'RLS probe ' || r.role),
      now(), now(), '', '', '', ''
    );

    insert into auth.identities (id, user_id, provider, provider_id, identity_data, created_at, updated_at, last_sign_in_at)
    values (gen_random_uuid(), v_id, 'email', v_id::text,
            jsonb_build_object('sub', v_id::text, 'email', r.email, 'email_verified', true),
            now(), now(), now());
  end loop;
end $$;
