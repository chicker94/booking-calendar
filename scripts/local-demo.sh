#!/bin/sh
# 로컬 Supabase에 시험용 계정(demo@example.test / local-demo-only)과 가상 예약을 넣는다.
set -eu
cd "$(dirname "$0")/.."
eval "$(npx supabase status -o env 2>/dev/null | grep -E '^(API_URL|DB_URL|SERVICE_ROLE_KEY)=')"
case "$API_URL" in http://127.0.0.1:*) ;; *) echo "로컬에서만 실행합니다"; exit 1;; esac
DB=supabase_db_airbnb-calendar
docker exec "$DB" psql -qU postgres -c "delete from auth.users where email = 'demo@example.test'"
ID=$(curl -sf "$API_URL/auth/v1/admin/users" -H "apikey: $SERVICE_ROLE_KEY" -H "authorization: Bearer $SERVICE_ROLE_KEY" \
  -H 'content-type: application/json' -d '{"email":"demo@example.test","password":"local-demo-only","email_confirm":true}' \
  | python3 -c 'import json,sys; print(json.load(sys.stdin)["id"])')
docker exec -i "$DB" psql -qU postgres -v ON_ERROR_STOP=1 -v uid="$ID" <<'SQL'
with l as (
  insert into public.listings (user_id, name, account_label, color, ical_url, last_success_at, created_at) values
    (:'uid', '연남 스튜디오', '아이폰 계정', '#f4b59f', 'https://www.airbnb.com/calendar/ical/1.ics?s=demo', now() - interval '12 minutes', now() - interval '3 days'),
    (:'uid', '성수 투룸', '갤럭시 계정', '#a9c8ee', 'https://www.airbnb.com/calendar/ical/2.ics?s=demo', now() - interval '12 minutes', now() - interval '2 days'),
    (:'uid', '제주 돌담집', '보안폴더 계정', '#a8d0b0', 'https://www.airbnb.com/calendar/ical/3.ics?s=demo', now() - interval '12 minutes', now() - interval '1 day')
  returning id, name
), d as (select date_trunc('month', now() at time zone 'Asia/Seoul')::date m)
insert into public.reservations (user_id, listing_id, source, external_key, start_date, end_date, guest_name, memo, status)
select :'uid', l.id, v.source, v.key, d.m + v.s, d.m + v.e, v.guest, v.memo, v.status
from d, (values
  ('연남 스튜디오','airbnb','c1',1,4,'김민서','','active'), ('연남 스튜디오','airbnb','c2',4,6,'','','active'),
  ('연남 스튜디오','airbnb','c3',10,15,'Emma Wilson','늦은 체크인 (밤 11시)','active'), ('연남 스튜디오','airbnb','c4',24,27,'','','active'),
  ('연남 스튜디오','airbnb','c5',17,19,'','','cancelled'),
  ('성수 투룸','airbnb','c1',3,9,'박지훈','','active'), ('성수 투룸','airbnb','c2',9,11,'','','active'),
  ('성수 투룸','airbnb','c3',18,21,'이수진','아기 침대 요청','active'), ('성수 투룸','blocked','b1',21,23,'','','active'),
  ('성수 투룸','manual',null,29,33,'최유나','지인 예약','active'),
  ('제주 돌담집','airbnb','c1',6,10,'','','active'), ('제주 돌담집','airbnb','c2',12,17,'Tanaka','','active'),
  ('제주 돌담집','airbnb','c3',22,30,'정하늘','','active')
) v(name, source, key, s, e, guest, memo, status) join l on l.name = v.name;
SQL
echo "준비됨"
