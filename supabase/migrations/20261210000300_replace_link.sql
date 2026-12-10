-- 달력 링크를 바꾸면 바로 다시 확인할 수 있게 기록을 비운다.
-- 다른 숙소의 링크로 바뀐 경우에는 이전 링크에서 온 예약도 지운다. 그대로 두면 "취소됨"으로 잘못 남는다.
-- 같은 숙소의 링크가 새로 발급된 경우와 직접 등록한 예약은 건드리지 않는다.
create function public.link_replaced() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  new.last_attempt_at := null;
  new.last_success_at := null;
  new.last_error := null;
  if substring(new.ical_url from '/calendar/ical/([^/?#]+)\.ics')
     is distinct from substring(old.ical_url from '/calendar/ical/([^/?#]+)\.ics') then
    delete from public.reservations where listing_id = old.id and source <> 'manual';
  end if;
  return new;
end $$;
revoke execute on function public.link_replaced() from public, anon, authenticated;

create trigger link_replaced before update of ical_url on public.listings
  for each row when (new.ical_url is distinct from old.ical_url)
  execute function public.link_replaced();
