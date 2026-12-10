begin;
create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;
select plan(30);

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-00000000000a', 'a@example.test'),
  ('00000000-0000-0000-0000-00000000000b', 'b@example.test');
insert into public.listings (id, user_id, name, color, ical_url) values
  ('10000000-0000-0000-0000-00000000000a', '00000000-0000-0000-0000-00000000000a', 'A집', '#112233', 'https://www.airbnb.com/calendar/ical/1.ics?s=secret'),
  ('10000000-0000-0000-0000-00000000000b', '00000000-0000-0000-0000-00000000000b', 'B집', '#112233', null);
insert into public.reservations (id, user_id, listing_id, source, external_key, start_date, end_date, status) values
  ('20000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000a', '10000000-0000-0000-0000-00000000000a', 'airbnb', 'code:1', '2026-12-20', '2026-12-22', 'active'),
  ('20000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-00000000000a', '10000000-0000-0000-0000-00000000000a', 'airbnb', 'code:2', '2026-12-23', '2026-12-24', 'cancelled'),
  ('20000000-0000-0000-0000-00000000000b', '00000000-0000-0000-0000-00000000000b', '10000000-0000-0000-0000-00000000000b', 'airbnb', 'code:1', '2026-12-20', '2026-12-22', 'active');

-- 로그인하지 않은 사람
set local role anon;
select throws_ok('select id from public.listings', '42501', null, '비로그인: 숙소 조회 거부');
select throws_ok('select id from public.reservations', '42501', null, '비로그인: 예약 조회 거부');
select throws_ok($$insert into public.listings (name, color) values ('x', '#000000')$$, '42501', null, '비로그인: 등록 거부');
select ok(public.heartbeat() is not null, '비로그인: 활동 확인 함수는 사용 가능');

-- 사용자 A
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000000a","role":"authenticated"}';
select results_eq('select name from public.listings', array['A집'], '내 숙소만 보인다');
select is((select count(*) from public.reservations), 2::bigint, '내 예약만 보인다');
select throws_ok('select ical_url from public.listings', '42501', null, '달력 링크는 본인도 읽을 수 없다');
select throws_ok('select * from public.listings', '42501', null, '전체 열 조회로도 링크를 읽을 수 없다');
select throws_ok($$select id from public.listings where ical_url like '%secret%'$$, '42501', null, '조건 검색으로 링크를 추측할 수 없다');
select throws_ok($$update public.listings set color = '#ffffff' returning ical_url$$, '42501', null, '수정 결과로도 링크를 읽을 수 없다');
select lives_ok($$update public.listings set ical_url = 'https://www.airbnb.co.kr/calendar/ical/1.ics?s=b&locale=ko' where name = 'A집'$$, '링크 교체는 가능');
select throws_ok($$update public.listings set ical_url = 'https://evil.com/calendar/ical/2.ics'$$, '23514', null, '다른 사이트 링크는 거부');
select throws_ok($$update public.listings set user_id = '00000000-0000-0000-0000-00000000000b'$$, '42501', null, '소유자는 바꿀 수 없다');

select lives_ok($$insert into public.reservations (listing_id, start_date, end_date, guest_name) values ('10000000-0000-0000-0000-00000000000a', '2026-12-30', '2027-01-02', '홍길동')$$, '직접 등록 가능');
select throws_ok($$insert into public.reservations (listing_id, start_date, end_date) values ('10000000-0000-0000-0000-00000000000b', '2026-12-30', '2027-01-02')$$, '23503', null, '남의 숙소에는 등록할 수 없다');
select throws_ok($$insert into public.reservations (listing_id, start_date, end_date) values ('10000000-0000-0000-0000-00000000000a', '2026-12-30', '2026-12-30')$$, '23514', null, '0박은 거부');
select lives_ok($$update public.reservations set start_date = '2026-12-29' where source = 'manual'$$, '직접 등록한 예약은 날짜 수정 가능');
select lives_ok($$update public.reservations set guest_name = '김손님', memo = '늦은 체크인' where id = '20000000-0000-0000-0000-000000000001'$$, '에어비앤비 예약의 이름과 메모 수정 가능');
select throws_ok($$update public.reservations set end_date = '2026-12-25' where id = '20000000-0000-0000-0000-000000000001'$$, '42501', null, '에어비앤비 예약의 날짜 수정은 거부');

delete from public.reservations where id in ('20000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000002');
select is((select count(*) from public.reservations where source = 'airbnb'), 1::bigint, '취소된 예약만 지워진다');
update public.reservations set memo = '침입' where id = '20000000-0000-0000-0000-00000000000b';
delete from public.listings where id = '10000000-0000-0000-0000-00000000000b';

reset role;
select is((select memo from public.reservations where id = '20000000-0000-0000-0000-00000000000b'), '', '남의 예약은 바뀌지 않는다');
select is((select count(*) from public.listings), 2::bigint, '남의 숙소는 지워지지 않는다');
select ok(not has_schema_privilege('authenticated', 'cron', 'usage'), '예약 작업은 사용자가 볼 수 없다');
select ok(not has_table_privilege('authenticated', 'vault.decrypted_secrets', 'select'), '서버 비밀 값은 사용자가 볼 수 없다');

-- 링크 교체
update public.listings set last_attempt_at = now(), last_success_at = now() where name = 'A집';
insert into public.reservations (user_id, listing_id, source, external_key, start_date, end_date) values
  ('00000000-0000-0000-0000-00000000000a', '10000000-0000-0000-0000-00000000000a', 'blocked', 'uid:b', '2027-01-05', '2027-01-06');
set local role authenticated;
update public.listings set name = 'A집 새이름';
select is((select count(*) from public.reservations), 3::bigint, '이름만 바꾸면 예약이 그대로다');
select ok((select last_success_at is not null from public.listings), '이름만 바꾸면 확인 기록도 그대로다');
update public.listings set ical_url = 'https://www.airbnb.com/calendar/ical/1.ics?s=reissued';
select is((select count(*) from public.reservations), 3::bigint, '같은 숙소의 새 링크면 예약과 메모가 남는다');
select ok((select last_attempt_at is null from public.listings), '링크를 바꾸면 바로 다시 확인한다');
update public.listings set ical_url = 'https://www.airbnb.com/calendar/ical/999.ics?s=x';
select results_eq('select source from public.reservations', array['manual'], '다른 숙소 링크면 이전 예약은 지워지고 직접 등록은 남는다');
reset role;
select is((select count(*) from public.reservations where user_id = '00000000-0000-0000-0000-00000000000b'), 1::bigint, '다른 사용자 예약은 영향이 없다');
select * from finish();
rollback;
