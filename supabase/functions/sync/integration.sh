#!/bin/sh
# 로컬 Supabase의 시험용 키를 읽어 통합 확인을 실행한다.
set -eu
cd "$(dirname "$0")/../../.."
eval "$(npx supabase status -o env 2>/dev/null | grep -E '^(API_URL|PUBLISHABLE_KEY|SERVICE_ROLE_KEY)=')"
SUPABASE_URL="$API_URL" PUBLISHABLE_KEY="$PUBLISHABLE_KEY" SUPABASE_SERVICE_ROLE_KEY="$SERVICE_ROLE_KEY" \
  deno run --allow-net=127.0.0.1 --allow-env --config supabase/functions/sync/deno.json \
  supabase/functions/sync/integration_check.ts
