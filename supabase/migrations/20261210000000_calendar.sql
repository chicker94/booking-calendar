-- 숙소와 예약. 브라우저와 앱은 로그인한 본인 자료만, 허용된 열만 다룰 수 있다.

create table public.listings (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 40),
  account_label text not null default '' check (char_length(account_label) <= 40),
  color text not null check (color ~ '^#[0-9a-f]{6}$'),
  -- 비밀 링크. 등록과 교체만 되고 화면에서는 다시 읽을 수 없다.
  ical_url text check (
    ical_url ~ '^https://(www\.)?airbnb\.[a-z.]{2,6}/calendar/ical/[^/?#]+\.ics(\?[^#\s]*)?$'
    and char_length(ical_url) <= 500
  ),
  has_link boolean generated always as (ical_url is not null) stored,
  last_attempt_at timestamptz,
  last_success_at timestamptz,
  last_error text,
  created_at timestamptz not null default now(),
  unique (id, user_id)
);
create index listings_user on public.listings (user_id);

create table public.reservations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  listing_id uuid not null,
  source text not null default 'manual' check (source in ('airbnb', 'blocked', 'manual')),
  external_key text,
  start_date date not null,
  end_date date not null,
  guest_name text not null default '' check (char_length(guest_name) <= 60),
  memo text not null default '' check (char_length(memo) <= 1000),
  status text not null default 'active' check (status in ('active', 'cancelled')),
  created_at timestamptz not null default now(),
  check (end_date > start_date),
  check ((source = 'manual') = (external_key is null)),
  unique (listing_id, external_key),
  -- 남의 숙소에 예약을 붙일 수 없게 한다.
  foreign key (listing_id, user_id) references public.listings (id, user_id) on delete cascade
);
create index reservations_user_dates on public.reservations (user_id, end_date);

-- 에어비앤비에서 온 예약의 날짜와 숙소는 동기화만 바꿀 수 있다.
create function public.keep_synced_dates() returns trigger
language plpgsql set search_path = '' as $$
begin
  if current_user = 'authenticated' and old.source <> 'manual'
     and (new.start_date, new.end_date, new.listing_id)
         is distinct from (old.start_date, old.end_date, old.listing_id) then
    raise exception '에어비앤비 예약의 날짜는 직접 바꿀 수 없습니다' using errcode = '42501';
  end if;
  return new;
end $$;
create trigger keep_synced_dates before update on public.reservations
  for each row execute function public.keep_synced_dates();

alter table public.listings enable row level security;
alter table public.reservations enable row level security;

create policy "own listings" on public.listings to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

create policy "read own" on public.reservations for select to authenticated
  using (user_id = (select auth.uid()));
create policy "add own manual" on public.reservations for insert to authenticated
  with check (user_id = (select auth.uid()) and source = 'manual');
create policy "edit own" on public.reservations for update to authenticated
  using (user_id = (select auth.uid()) and source <> 'blocked')
  with check (user_id = (select auth.uid()));
create policy "delete own manual or cancelled" on public.reservations for delete to authenticated
  using (user_id = (select auth.uid()) and (source = 'manual' or status = 'cancelled'));

-- 기본으로 열리는 권한을 모두 거두고 필요한 열만 연다.
revoke all on public.listings, public.reservations from public, anon, authenticated;
grant select (id, name, account_label, color, has_link, last_attempt_at, last_success_at, last_error, created_at)
  on public.listings to authenticated;
grant insert (name, account_label, color, ical_url) on public.listings to authenticated;
grant update (name, account_label, color, ical_url) on public.listings to authenticated;
grant delete on public.listings to authenticated;
-- 접근 규칙 비교에 쓰는 user_id는 정책 안에서만 필요하므로 열지 않는다.

grant select (id, listing_id, source, start_date, end_date, guest_name, memo, status)
  on public.reservations to authenticated;
grant insert (listing_id, start_date, end_date, guest_name, memo) on public.reservations to authenticated;
grant update (listing_id, start_date, end_date, guest_name, memo) on public.reservations to authenticated;
grant delete on public.reservations to authenticated;

grant select, insert, update, delete on public.listings, public.reservations to service_role;
revoke execute on function public.keep_synced_dates() from public, anon, authenticated;

-- 중지 방지용 외부 호출. 개인정보 없이 현재 시각만 돌려준다.
create function public.heartbeat() returns timestamptz
language sql stable set search_path = '' as 'select pg_catalog.now()';
revoke execute on function public.heartbeat() from public, authenticated;
grant execute on function public.heartbeat() to anon;
