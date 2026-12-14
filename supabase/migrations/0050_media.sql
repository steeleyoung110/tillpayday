-- Photos and videos on repair requests and in chat.
--
-- Files live in the private `lodgebook-media` bucket. The path says what a
-- file belongs to, and storage RLS lets you read it only if you can read
-- that thing, upload it only into a conversation or request you belong to
-- (under your own user id), and delete it only if you uploaded it (or are
-- the owner):
--
--   t/<ticket id>/<uploader id>/<file>        a request's photos
--   c/org/<org>/<uploader id>/<file>          an association's group chat
--   c/dm/<member id>/<uploader id>/<file>     a member's chat with the owner
--
-- Messages and replies carry an `attachments` list; triggers refuse any
-- entry that isn't a file the author uploaded into that same conversation
-- or request. A message or reply may now be photos only (no text).

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'lodgebook-media', 'lodgebook-media', false, 52428800,
  array['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/heic', 'image/heif',
        'video/mp4', 'video/quicktime', 'video/webm']
)
on conflict (id) do update
  set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

-- Who may see a media path: whoever may see the request or conversation it belongs to.
create or replace function public.can_see_media(p_name text)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  p text[] := string_to_array(p_name, '/');
  uuid_re constant text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
begin
  if p[1] = 't' and p[2] ~ uuid_re then
    return exists (
      select 1 from public.tickets t
      where t.id = p[2]::uuid and public.can_see_ticket(t.created_by, t.author_role, t.org));
  elsif p[1] = 'c' and p[2] = 'org' and p[3] ~ '^[a-z0-9][a-z0-9-]{0,62}$' then
    return public.can_chat(p[3], null);
  elsif p[1] = 'c' and p[2] = 'dm' and p[3] ~ uuid_re then
    return public.can_chat(null, p[3]::uuid);
  end if;
  return false;
end;
$$;

-- Who may upload to a path: someone who can see it, into their own folder,
-- and not into a closed request (unless they're the owner).
create or replace function public.can_upload_media(p_name text)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  p text[] := string_to_array(p_name, '/');
  v_uploader text;
begin
  if auth.uid() is null or not public.can_see_media(p_name) then
    return false;
  end if;
  v_uploader := case when p[1] = 't' then p[3] else p[4] end;
  if v_uploader is distinct from auth.uid()::text then
    return false;
  end if;
  -- Exactly one file name after the uploader folder.
  if array_length(p, 1) <> (case when p[1] = 't' then 4 else 5 end) then
    return false;
  end if;
  if p[1] = 't' and not public.is_owner() and exists (
    select 1 from public.tickets t where t.id = p[2]::uuid and t.status = 'closed'
  ) then
    return false;
  end if;
  return true;
end;
$$;
revoke all on function public.can_see_media(text) from public, anon;
revoke all on function public.can_upload_media(text) from public, anon;
grant execute on function public.can_see_media(text) to authenticated;
grant execute on function public.can_upload_media(text) to authenticated;

create policy "lodgebook media - read" on storage.objects
  for select to authenticated
  using (bucket_id = 'lodgebook-media' and (select public.can_see_media(name)));
create policy "lodgebook media - upload" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'lodgebook-media' and (select public.can_upload_media(name)));
create policy "lodgebook media - delete" on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'lodgebook-media'
    and (
      (select public.is_owner())
      or ((select public.can_upload_media(name)))
    )
  );

-- An attachments list must be at most 10 files, each one the caller uploaded
-- under `p_prefix` (their own folder in this request or conversation).
create or replace function public.lodgebook_check_attachments(p_atts jsonb, p_prefix text)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  a jsonb;
begin
  if jsonb_typeof(p_atts) <> 'array' then
    raise exception 'Attachments must be a list.';
  end if;
  if jsonb_array_length(p_atts) > 10 then
    raise exception 'Up to 10 photos or videos at a time.';
  end if;
  for a in select * from jsonb_array_elements(p_atts) loop
    if jsonb_typeof(a) <> 'object'
       or coalesce(a ->> 'kind', '') not in ('image', 'video')
       or coalesce(a ->> 'path', '') !~ '^[a-z0-9/._-]+$'
       or char_length(a ->> 'path') > 300
       or left(a ->> 'path', length(p_prefix)) <> p_prefix then
      raise exception 'That attachment doesn''t belong here.';
    end if;
    if not exists (
      select 1 from storage.objects o
      where o.bucket_id = 'lodgebook-media' and o.name = a ->> 'path'
    ) then
      raise exception 'That photo or video didn''t finish uploading. Try again.';
    end if;
  end loop;
end;
$$;
revoke all on function public.lodgebook_check_attachments(jsonb, text) from public, anon, authenticated;

-- Chat: attachments column; text optional when there are attachments.
alter table public.chat_messages add column attachments jsonb not null default '[]'::jsonb;
alter table public.chat_messages drop constraint chat_messages_body_check;
alter table public.chat_messages add constraint chat_messages_body_check check (
  char_length(trim(body)) <= 4000
  and (char_length(trim(body)) >= 1 or jsonb_array_length(attachments) > 0)
);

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
  perform public.lodgebook_check_attachments(
    coalesce(new.attachments, '[]'::jsonb),
    case when new.org is not null
         then 'c/org/' || new.org || '/' || auth.uid()::text || '/'
         else 'c/dm/' || new.dm_member::text || '/' || auth.uid()::text || '/' end);
  new.author_id   := auth.uid();
  new.author_role := v_role;
  new.author_name := coalesce(public.lodgebook_display_name(auth.uid()), 'Someone');
  new.created_at  := now();
  new.body        := trim(new.body);
  return new;
end;
$$;

-- Request replies: same idea. Status lines never carry attachments.
alter table public.ticket_comments add column attachments jsonb not null default '[]'::jsonb;
alter table public.ticket_comments drop constraint ticket_comments_body_check;
alter table public.ticket_comments add constraint ticket_comments_body_check check (
  char_length(trim(body)) <= 5000
  and (char_length(trim(body)) >= 1 or jsonb_array_length(attachments) > 0)
);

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
  if new.kind = 'status' and jsonb_array_length(coalesce(new.attachments, '[]'::jsonb)) > 0 then
    raise exception 'Status lines can''t carry attachments.';
  end if;
  perform public.lodgebook_check_attachments(
    coalesce(new.attachments, '[]'::jsonb),
    't/' || new.ticket_id::text || '/' || auth.uid()::text || '/');
  new.author_id   := auth.uid();
  new.author_role := v_role;
  new.author_name := coalesce(public.lodgebook_display_name(auth.uid()), 'Someone');
  new.created_at  := now();
  new.body        := trim(new.body);
  return new;
end;
$$;

-- Test hygiene: probe accounts can clear their own uploads' rows too
-- (the files themselves are removed through the storage API).
create or replace function public.rls_probe_media_paths()
returns setof text
language sql
stable
security definer
set search_path = ''
as $$
  select o.name from storage.objects o
  where o.bucket_id = 'lodgebook-media'
    and o.owner = auth.uid()
    and exists (select 1 from auth.users u where u.id = auth.uid() and u.email like '%@tillpayday.local');
$$;
revoke all on function public.rls_probe_media_paths() from public, anon;
grant execute on function public.rls_probe_media_paths() to authenticated;
