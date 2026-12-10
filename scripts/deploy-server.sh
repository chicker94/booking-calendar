#!/bin/sh
# 연결된 Supabase 프로젝트에 DB, 함수, 예약 작업을 배포한다. 다시 실행해도 안전하다.
# 먼저: npx supabase login && npx supabase link --project-ref <프로젝트 ID>
set -eu
cd "$(dirname "$0")/.."
REF=$(cat supabase/.temp/project-ref)
TMP=$(mktemp -d); chmod 700 "$TMP"; trap 'rm -rf "$TMP"' EXIT

npx supabase db push --remote --yes
npx supabase functions deploy sync --use-api --yes

# 예약 작업 전용 토큰. 화면에 출력하지 않고 함수와 Vault 두 곳에만 넣는다.
TOKEN=$(openssl rand -hex 32)
printf 'SYNC_TOKEN=%s\n' "$TOKEN" > "$TMP/env"
cat > "$TMP/vault.sql" <<SQL
delete from vault.secrets where name in ('project_url', 'sync_token');
select vault.create_secret('https://$REF.supabase.co', 'project_url') is not null,
       vault.create_secret('$TOKEN', 'sync_token') is not null;
SQL
npx supabase secrets set --env-file "$TMP/env" --yes >/dev/null
npx supabase db query --remote --yes --file "$TMP/vault.sql" >/dev/null
echo "서버 배포 완료: $REF"
