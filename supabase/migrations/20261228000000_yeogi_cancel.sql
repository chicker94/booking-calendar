-- 여기어때 예약 취소 메일이 오면 그 예약을 취소로 바꾼다. 취소된 예약은 화면과 위젯에 나오지 않는다.

-- items: 예약 {code, place, room, start, end, guest} 또는 취소 {code, cancelled: true}.
-- 이미 받은 예약번호는 날짜만 맞춘다.
create or replace function public.import_yeogi(key text, items jsonb, attention text[] default '{}') returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  owner uuid;
  item record;
  target uuid;
  room_key text;
  fresh boolean;
  added int := 0;
  rejected int := 0;
  cancelled int := 0;
  cancel_subject constant text := '^\[여기어때\] 예약 취소 안내\(\d{4}\.\d\d\.\d\d, ?([A-Za-z0-9]{8,40})\)$';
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
    where i->'cancelled' is distinct from 'true'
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

  -- 예약을 모두 넣은 뒤 취소한다. 같은 확인에서 예약과 취소 메일이 함께 와도 취소로 끝난다.
  update public.reservations r set status = 'cancelled'
    where r.user_id = owner and r.source = 'yeogi' and r.status = 'active' and r.external_key in (
      select 'yeogi:' || (i->>'code') from jsonb_array_elements(items) i where i->'cancelled' = 'true'
      union all
      select 'yeogi:' || substring(a from cancel_subject) from unnest(import_yeogi.attention[1:200]) a);
  get diagnostics cancelled = row_count;

  -- 처리한 취소는 안내에서 뺀다. 메일로 등록한 적 없는 예약의 취소는 사람이 확인하도록 남긴다.
  update public.mail_links l set last_seen_at = now(),
    attention = coalesce((
      select array_agg(left(x.a, 120) order by x.n) from (
        select a, n from unnest(import_yeogi.attention[1:200]) with ordinality t(a, n)
        where not exists (select from public.mail_seen s
                          where s.user_id = owner and s.code = substring(a from cancel_subject))
        order by n limit 5) x), '{}')
    where l.user_id = owner;
  return jsonb_build_object('added', added, 'rejected', rejected, 'cancelled', cancelled);
end $$;
