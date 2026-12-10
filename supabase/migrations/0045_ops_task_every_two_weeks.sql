-- Ops board: tasks can repeat every 2 weeks (e.g. a recipe for the cookbook
-- every other Sunday). Checking one off puts the next copy 14 days later.

alter table public.ops_tasks drop constraint if exists ops_tasks_repeat_check;
alter table public.ops_tasks
  add constraint ops_tasks_repeat_check check (repeat in ('daily', 'weekly', 'biweekly', 'monthly'));
