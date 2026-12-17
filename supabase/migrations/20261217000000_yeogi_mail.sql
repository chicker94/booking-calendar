-- 여기어때 예약 확정 메일로 예약을 등록한다.
-- 사용자의 구글 계정에서 도는 스크립트가 연결 키로 import_yeogi를 부른다. 키는 해시만 보관한다.

alter table public.reservations drop constraint reservations_source_check;
alter table public.reservations add constraint reservations_source_check
  check (source in ('airbnb', 'blocked', 'manual', 'yeogi'));

-- 메일에 적힌 "제휴점명 / 객실명". 숙소 이름을 바꿔도 같은 객실로 이어진다.
alter table public.listings add column yeogi_room text check (char_length(yeogi_room) <= 120);
create unique index listings_yeogi_room on public.listings (user_id, yeogi_room);
grant select (yeogi_room) on public.listings to authenticated;

create table public.mail_links (
  user_id uuid primary key references auth.users (id) on delete cascade,
  key_hash bytea not null unique,
  created_at timestamptz not null default now(),
  last_seen_at timestamptz,
  -- 자동으로 처리하지 못한 메일의 제목 (취소 메일 포함)
  attention text[] not null default '{}'
);
-- 한 번 받은 예약번호. 사용자가 지운 예약이 다음 확인 때 되살아나지 않게 한다.
create table public.mail_seen (
  user_id uuid not null references auth.users (id) on delete cascade,
  code text not null,
  primary key (user_id, code)
);
alter table public.mail_links enable row level security;
alter table public.mail_seen enable row level security;
create policy "own link" on public.mail_links for select to authenticated using (user_id = (select auth.uid()));
create policy "drop own link" on public.mail_links for delete to authenticated using (user_id = (select auth.uid()));
revoke all on public.mail_links, public.mail_seen from public, anon, authenticated;
grant select (created_at, last_seen_at, attention) on public.mail_links to authenticated;
grant delete on public.mail_links to authenticated;

-- 여기어때 예약은 취소 메일을 자동으로 처리하지 않으므로 본인이 지울 수 있어야 한다.
drop policy "delete own manual or cancelled" on public.reservations;
create policy "delete own manual, mail or cancelled" on public.reservations for delete to authenticated
  using (user_id = (select auth.uid()) and (source in ('manual', 'yeogi') or status = 'cancelled'));

-- 에어비앤비 링크를 바꿔도 여기어때 예약은 남긴다.
create or replace function public.link_replaced() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  new.last_attempt_at := null;
  new.last_success_at := null;
  new.last_error := null;
  if substring(new.ical_url from '/calendar/ical/([^/?#]+)\.ics')
     is distinct from substring(old.ical_url from '/calendar/ical/([^/?#]+)\.ics') then
    delete from public.reservations where listing_id = old.id and source in ('airbnb', 'blocked');
  end if;
  return new;
end $$;

-- 새 연결 키를 만든다. 원래 값은 이때 한 번만 돌려주고, 이전 키는 바로 못 쓰게 된다.
create function public.create_mail_key() returns text
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  k text := encode(extensions.gen_random_bytes(32), 'hex');
begin
  if me is null then raise exception '로그인이 필요합니다' using errcode = '42501'; end if;
  insert into public.mail_links (user_id, key_hash) values (me, sha256(convert_to(k, 'UTF8')))
  on conflict (user_id) do update
    set key_hash = excluded.key_hash, created_at = now(), last_seen_at = null, attention = '{}';
  return k;
end $$;
revoke execute on function public.create_mail_key() from public, anon;
grant execute on function public.create_mail_key() to authenticated;

-- items: [{code, place, room, start, end, guest}]. 이미 받은 예약번호는 날짜만 맞춘다.
create function public.import_yeogi(key text, items jsonb, attention text[] default '{}') returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  owner uuid;
  item record;
  target uuid;
  room_key text;
  fresh boolean;
  added int := 0;
  rejected int := 0;
  palette text[] := array['#f4b59f','#a9c8ee','#a8d0b0','#c9b8ec','#9ed6d0','#efb0c1','#f0d48a','#d6c3ad'];
begin
  select l.user_id into owner from public.mail_links l
    where l.key_hash = sha256(convert_to(import_yeogi.key, 'UTF8')) for update;
  if owner is null then raise exception '연결 키가 올바르지 않습니다' using errcode = '42501'; end if;
  if jsonb_typeof(items) is distinct from 'array' or jsonb_array_length(items) > 200 then
    raise exception '자료 형식이 올바르지 않습니다' using errcode = '22023';
  end if;

  for item in
    select btrim(i->>'code') code, btrim(i->>'place') place, btrim(i->>'room') room,
           i->>'start' s, i->>'end' e, left(btrim(coalesce(i->>'guest', '')), 60) guest
    from jsonb_array_elements(items) i
  loop
    if item.code ~ '^[A-Za-z0-9]{8,40}$' and char_length(item.room) between 1 and 40
       and char_length(item.place) between 1 and 70
       and pg_input_is_valid(item.s, 'date') and pg_input_is_valid(item.e, 'date')
       and item.s ~ '^\d{4}-\d\d-\d\d$' and item.e ~ '^\d{4}-\d\d-\d\d$'
       and item.e::date - item.s::date between 1 and 365 then
      null;
    else
      rejected := rejected + 1;
      continue;
    end if;

    insert into public.mail_seen (user_id, code) values (owner, item.code) on conflict do nothing;
    fresh := found;
    if not fresh then
      update public.reservations set start_date = item.s::date, end_date = item.e::date
        where user_id = owner and source = 'yeogi' and external_key = 'yeogi:' || item.code
          and (start_date, end_date) is distinct from (item.s::date, item.e::date);
      continue;
    end if;

    room_key := item.place || ' / ' || item.room;
    select id into target from public.listings where user_id = owner and yeogi_room = room_key;
    if target is null then
      -- 같은 이름으로 미리 만들어 둔 숙소가 있으면 이어 쓴다.
      update public.listings set yeogi_room = room_key
        where id = (select id from public.listings
                    where user_id = owner and name = item.room and yeogi_room is null
                    order by created_at limit 1)
        returning id into target;
    end if;
    if target is null then
      insert into public.listings (user_id, name, account_label, color, yeogi_room)
        select owner, item.room, '여기어때', palette[(1 + count(*) % 8)::int], room_key
        from public.listings where user_id = owner
        returning id into target;
    end if;
    insert into public.reservations (user_id, listing_id, source, external_key, start_date, end_date, guest_name)
      values (owner, target, 'yeogi', 'yeogi:' || item.code, item.s::date, item.e::date, item.guest);
    added := added + 1;
  end loop;

  update public.mail_links l set last_seen_at = now(),
    attention = coalesce((select array_agg(left(a, 120)) from unnest(import_yeogi.attention[1:5]) a), '{}')
    where l.user_id = owner;
  return jsonb_build_object('added', added, 'rejected', rejected);
end $$;
revoke execute on function public.import_yeogi(text, jsonb, text[]) from public, authenticated;
grant execute on function public.import_yeogi(text, jsonb, text[]) to anon;
