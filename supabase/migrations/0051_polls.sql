-- Polls in association group chats. A poll is a chat message (its question is
-- the message body) plus a chat_polls row. The person who creates it picks:
--
--   named      everyone in the chat sees who picked what. You can change or
--              take back your vote while the poll is open.
--   anonymous  nobody sees who picked what - not other members, not the
--              owner, not even the voter afterwards. The database never
--              stores a voter next to a choice: it keeps "this person has
--              voted" (chat_poll_ballots) and the running counts
--              (chat_poll_tally) in separate tables with no link between
--              them, and nobody can read either table directly. Because of
--              that, an anonymous vote is final.
--
-- Polls live only in group chats (org), never in direct messages. Who can
-- see and vote = who can read that group (can_chat). Every write goes
-- through the security-definer functions below; members have no direct
-- insert/update/delete on any poll table.

create table public.chat_polls (
  id          uuid primary key default gen_random_uuid(),
  message_id  uuid not null unique references public.chat_messages (id) on delete cascade,
  org         text not null,
  question    text not null check (char_length(question) between 1 and 300),
  options     text[] not null check (
                cardinality(options) between 2 and 10
                and array_position(options, null) is null),
  anonymous   boolean not null,
  created_by  uuid not null references auth.users (id) on delete cascade,
  created_at  timestamptz not null default now(),
  closed_at   timestamptz,
  changed_at  timestamptz not null default now()
);
create index chat_polls_org_idx on public.chat_polls (org, created_at desc);

-- Named votes: one row per voter, readable only through chat_poll_results().
create table public.chat_poll_votes (
  poll_id    uuid not null references public.chat_polls (id) on delete cascade,
  voter_id   uuid not null references auth.users (id) on delete cascade,
  voter_name text not null,
  choice     smallint not null check (choice >= 0),
  voted_at   timestamptz not null default now(),
  primary key (poll_id, voter_id)
);

-- Anonymous votes: who has voted (no choice) ...
create table public.chat_poll_ballots (
  poll_id  uuid not null references public.chat_polls (id) on delete cascade,
  voter_id uuid not null references auth.users (id) on delete cascade,
  primary key (poll_id, voter_id)
);
-- ... and the counts per option (no voter).
create table public.chat_poll_tally (
  poll_id uuid not null references public.chat_polls (id) on delete cascade,
  choice  smallint not null check (choice >= 0),
  votes   integer not null default 0 check (votes >= 0),
  primary key (poll_id, choice)
);

alter table public.chat_polls enable row level security;
alter table public.chat_poll_votes enable row level security;
alter table public.chat_poll_ballots enable row level security;
alter table public.chat_poll_tally enable row level security;

-- The poll itself (question, options, open/closed) is readable by the group.
create policy chat_polls_select on public.chat_polls
  for select to authenticated
  using ((select public.can_chat(org, null)));

-- No policies on votes/ballots/tally: with RLS on and no policy, every
-- direct read returns nothing, for every role, including the owner.
revoke all on public.chat_polls, public.chat_poll_votes, public.chat_poll_ballots, public.chat_poll_tally from anon, authenticated;
grant select on public.chat_polls to authenticated;

-- Create a poll: posts the question in the group chat and attaches the poll.
create or replace function public.chat_create_poll(p_org text, p_question text, p_options text[], p_anonymous boolean)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_msg  uuid;
  v_poll uuid;
  v_opts text[];
begin
  if p_org is null or not public.can_chat(p_org, null) then
    raise exception 'You can''t post in this conversation.';
  end if;
  select coalesce(array_agg(trim(o) order by i), '{}') into v_opts
  from unnest(p_options) with ordinality as t(o, i)
  where o is not null and trim(o) <> '';
  if cardinality(v_opts) < 2 or cardinality(v_opts) > 10 then
    raise exception 'A poll needs 2 to 10 choices.';
  end if;
  if exists (select 1 from unnest(v_opts) o where char_length(o) > 100) then
    raise exception 'Each choice can be up to 100 characters.';
  end if;
  if (select count(distinct lower(o)) from unnest(v_opts) o) <> cardinality(v_opts) then
    raise exception 'Two choices are the same.';
  end if;
  if char_length(trim(coalesce(p_question, ''))) not between 1 and 300 then
    raise exception 'Write a question (up to 300 characters).';
  end if;

  -- The stamp trigger fills in author, role and name.
  insert into public.chat_messages (org, body) values (p_org, trim(p_question)) returning id into v_msg;
  insert into public.chat_polls (message_id, org, question, options, anonymous, created_by)
  values (v_msg, p_org, trim(p_question), v_opts, coalesce(p_anonymous, false), auth.uid())
  returning id into v_poll;
  if p_anonymous then
    insert into public.chat_poll_tally (poll_id, choice)
    select v_poll, g - 1 from generate_series(1, cardinality(v_opts)) g;
  end if;
  return v_poll;
end;
$$;

-- Vote. Named: sets or changes your vote. Anonymous: once, final.
create or replace function public.chat_vote(p_poll uuid, p_choice integer)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  p public.chat_polls;
begin
  select * into p from public.chat_polls where id = p_poll;
  if not found or not public.can_chat(p.org, null) then
    raise exception 'That poll isn''t available.';
  end if;
  if p.closed_at is not null then
    raise exception 'This poll is closed.';
  end if;
  if p_choice is null or p_choice < 0 or p_choice >= cardinality(p.options) then
    raise exception 'That isn''t one of the choices.';
  end if;

  if p.anonymous then
    begin
      insert into public.chat_poll_ballots (poll_id, voter_id) values (p.id, auth.uid());
    exception when unique_violation then
      raise exception 'You''ve already voted. Anonymous votes can''t be changed.';
    end;
    update public.chat_poll_tally set votes = votes + 1 where poll_id = p.id and choice = p_choice;
  else
    insert into public.chat_poll_votes (poll_id, voter_id, voter_name, choice)
    values (p.id, auth.uid(), coalesce(public.lodgebook_display_name(auth.uid()), 'Someone'), p_choice)
    on conflict (poll_id, voter_id) do update set choice = excluded.choice, voted_at = now();
  end if;
  update public.chat_polls set changed_at = now() where id = p.id;
end;
$$;

-- Take back a named vote (Undo). Anonymous votes can't be taken back.
create or replace function public.chat_unvote(p_poll uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  p public.chat_polls;
begin
  select * into p from public.chat_polls where id = p_poll;
  if not found or not public.can_chat(p.org, null) then
    raise exception 'That poll isn''t available.';
  end if;
  if p.anonymous then
    raise exception 'Anonymous votes can''t be changed.';
  end if;
  if p.closed_at is not null then
    raise exception 'This poll is closed.';
  end if;
  delete from public.chat_poll_votes where poll_id = p.id and voter_id = auth.uid();
  update public.chat_polls set changed_at = now() where id = p.id;
end;
$$;

-- Close or reopen (the creator or the owner).
create or replace function public.chat_close_poll(p_poll uuid, p_closed boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  p public.chat_polls;
begin
  select * into p from public.chat_polls where id = p_poll;
  if not found or not public.can_chat(p.org, null)
     or not (p.created_by = auth.uid() or public.is_owner()) then
    raise exception 'Only the person who made this poll can close it.';
  end if;
  update public.chat_polls
     set closed_at = case when p_closed then coalesce(closed_at, now()) else null end,
         changed_at = now()
   where id = p.id;
end;
$$;

-- Results for the polls the caller can see. For anonymous polls: counts and
-- whether YOU voted - never names, never your own choice.
create or replace function public.chat_poll_results(p_polls uuid[])
returns table (poll_id uuid, counts integer[], voters jsonb, total integer, my_choice integer, i_voted boolean)
language sql
stable
security definer
set search_path = ''
as $$
  select p.id,
         case when p.anonymous then
           (select array_agg(t.votes order by t.choice) from public.chat_poll_tally t where t.poll_id = p.id)
         else
           (select array_agg((select count(*)::int from public.chat_poll_votes v where v.poll_id = p.id and v.choice = g - 1) order by g)
              from generate_series(1, cardinality(p.options)) g)
         end,
         case when p.anonymous then null else
           (select coalesce(jsonb_agg(jsonb_build_object('name', v.voter_name, 'choice', v.choice) order by v.voted_at), '[]'::jsonb)
              from public.chat_poll_votes v where v.poll_id = p.id)
         end,
         case when p.anonymous then
           (select coalesce(sum(t.votes), 0)::int from public.chat_poll_tally t where t.poll_id = p.id)
         else
           (select count(*)::int from public.chat_poll_votes v where v.poll_id = p.id)
         end,
         case when p.anonymous then null else
           (select v.choice::int from public.chat_poll_votes v where v.poll_id = p.id and v.voter_id = auth.uid())
         end,
         case when p.anonymous then
           exists (select 1 from public.chat_poll_ballots b where b.poll_id = p.id and b.voter_id = auth.uid())
         else
           exists (select 1 from public.chat_poll_votes v where v.poll_id = p.id and v.voter_id = auth.uid())
         end
  from public.chat_polls p
  where p.id = any (p_polls) and public.can_chat(p.org, null);
$$;

revoke all on function public.chat_create_poll(text, text, text[], boolean) from public, anon;
revoke all on function public.chat_vote(uuid, integer) from public, anon;
revoke all on function public.chat_unvote(uuid) from public, anon;
revoke all on function public.chat_close_poll(uuid, boolean) from public, anon;
revoke all on function public.chat_poll_results(uuid[]) from public, anon;
grant execute on function public.chat_create_poll(text, text, text[], boolean) to authenticated;
grant execute on function public.chat_vote(uuid, integer) to authenticated;
grant execute on function public.chat_unvote(uuid) to authenticated;
grant execute on function public.chat_close_poll(uuid, boolean) to authenticated;
grant execute on function public.chat_poll_results(uuid[]) to authenticated;

-- Live updates: every vote/close bumps changed_at; clients re-fetch results.
alter publication supabase_realtime add table public.chat_polls;
