-- Deadline tracker: insurance renewals, licenses, inspections, tax dates,
-- permits and contracts, each with a due date and optional repeat. Personal
-- data, same rule as every owner table: only the row's owner can read or
-- write it, so tenant, board and committee logins read zero rows.
--
-- A repeating deadline is never "finished": marking it done moves due_date
-- forward one period and records last_done_on (the app keeps the previous
-- values so Undo can put them back).

create table public.deadlines (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null default auth.uid() references auth.users (id) on delete cascade,
  property_id   uuid references public.properties (id) on delete cascade,
  title         text not null check (char_length(trim(title)) between 1 and 120),
  category      text not null default 'other'
                  check (category in ('insurance', 'license', 'inspection', 'tax', 'permit', 'contract', 'other')),
  due_date      date not null,
  repeat        text not null default 'none' check (repeat in ('none', 'monthly', 'quarterly', 'yearly')),
  -- Days before due_date to start warning (Overwatch now; phone alerts later).
  remind_days   integer[] not null default '{60,30,7}'
                  check (cardinality(remind_days) between 1 and 5 and 0 <= all (remind_days) and 365 >= all (remind_days)),
  notes         text check (notes is null or char_length(notes) <= 1000),
  done_at       timestamptz,
  last_done_on  date,
  created_at    timestamptz not null default now(),
  -- Only one-off deadlines get done_at; repeating ones roll forward instead.
  constraint deadlines_done_only_once check (done_at is null or repeat = 'none')
);
create index deadlines_user_due_idx on public.deadlines (user_id, due_date) where done_at is null;

alter table public.deadlines enable row level security;

-- Own rows only. A deadline can be tied to a property, but only to one of
-- your own (the foreign key alone would accept anyone's property id).
create policy "own deadlines - select" on public.deadlines
  for select using ((select auth.uid()) = user_id);
create policy "own deadlines - insert" on public.deadlines
  for insert with check (
    (select auth.uid()) = user_id
    and (property_id is null or exists (
      select 1 from public.properties p where p.id = property_id and p.user_id = (select auth.uid())))
  );
create policy "own deadlines - update" on public.deadlines
  for update using ((select auth.uid()) = user_id)
  with check (
    (select auth.uid()) = user_id
    and (property_id is null or exists (
      select 1 from public.properties p where p.id = property_id and p.user_id = (select auth.uid())))
  );
create policy "own deadlines - delete" on public.deadlines
  for delete using ((select auth.uid()) = user_id);

revoke all on public.deadlines from anon;
grant select, insert, update, delete on public.deadlines to authenticated;
