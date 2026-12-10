#!/bin/sh
# 사용: scripts/build-apk.sh [debug|release] [설정 파일]
set -eu
cd "$(dirname "$0")/.."
TYPE=${1:-release}
CONFIG=$(cd "$(dirname "${2:-supabase-public.json}")" && pwd)/$(basename "${2:-supabase-public.json}")
export ANDROID_HOME="${ANDROID_HOME:-/opt/homebrew/share/android-commandlinetools}"
[ "$TYPE" = debug ] || [ -f private/keystore.properties ] || { echo "서명 키가 없습니다 (README 참고)"; exit 1; }
node scripts/build-ui.mjs android/app/src/main/assets/ui "$CONFIG"
cd android
case "$TYPE" in
  debug) ./gradlew -q testDebugUnitTest lintDebug assembleDebug "-PsupabaseConfig=$CONFIG" ;;
  release) ./gradlew -q testDebugUnitTest lintRelease assembleRelease "-PsupabaseConfig=$CONFIG" ;;
esac
mkdir -p ../dist
cp "app/build/outputs/apk/$TYPE/app-$TYPE.apk" "../dist/booking-calendar-$TYPE.apk"
echo "APK 생성: dist/booking-calendar-$TYPE.apk"
