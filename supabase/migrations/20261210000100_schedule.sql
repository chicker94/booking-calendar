-- 1시간마다 sync 함수를 부른다. 주소와 토큰은 Vault에 따로 넣는다(README 참고).
create extension if not exists pg_cron;
create extension if not exists pg_net;

select cron.schedule('sync-airbnb', '17 * * * *', $$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'project_url') || '/functions/v1/sync',
    headers := jsonb_build_object(
      'content-type', 'application/json',
      'x-sync-token', (select decrypted_secret from vault.decrypted_secrets where name = 'sync_token')
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 60000
  )
  where exists (select 1 from vault.secrets where name = 'project_url')
    and exists (select 1 from vault.secrets where name = 'sync_token')
$$);

-- 실행 기록이 무료 용량을 차지하지 않게 30일만 보관한다.
select cron.schedule('trim-cron-log', '40 18 * * *',
  $$delete from cron.job_run_details where end_time < now() - interval '30 days'$$);
