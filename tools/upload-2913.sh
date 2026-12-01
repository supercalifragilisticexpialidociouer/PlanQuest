#!/usr/bin/env bash
# v2.9.12 资产上传：直连（代理会 408），失败整包重试
set -u
cd "$(dirname "$0")/.." || exit 1
TOK=$(cat .pq-gh-token)
RID=464740082
BASE="https://uploads.github.com/repos/supercalifragilisticexpialidociouer/PlanQuest/releases/$RID/assets"
export HTTPS_PROXY= HTTP_PROXY= https_proxy= http_proxy=

up() { # $1=local $2=name
  for i in 1 2 3 4 5 6 7 8; do
    echo "[$(date '+%H:%M:%S')] $2 attempt $i"
    code=$(curl -sS --http1.1 -X POST \
      -H "Authorization: Bearer $TOK" \
      -H "Accept: application/vnd.github+json" \
      -H "Content-Type: application/octet-stream" \
      --data-binary @"$1" --max-time 7200 \
      --speed-limit 8192 --speed-time 240 \
      -o /tmp/up-body.json -w '%{http_code} %{speed_upload} %{time_total}' \
      "$BASE?name=$2")
    echo "[$(date '+%H:%M:%S')] $2 -> $code"
    case "$code" in
      201*) echo "OK $2"; return 0 ;;
    esac
    head -c 200 /tmp/up-body.json; echo
    # 清理同名半成品再重试
    curl -s -m 30 -H "Authorization: Bearer $TOK" \
      "https://api.github.com/repos/supercalifragilisticexpialidociouer/PlanQuest/releases/$RID" \
      | python -c "
import sys,json
try:
  d=json.load(sys.stdin)
  for a in d.get('assets',[]):
    if a['name']=='$2' and a.get('state')!='uploaded': print(a['id'])
except Exception: pass
" | while read -r id; do
        [ -n "$id" ] && curl -s -X DELETE -H "Authorization: Bearer $TOK" \
          "https://api.github.com/repos/supercalifragilisticexpialidociouer/PlanQuest/releases/assets/$id" && echo "  cleaned $id"
      done
    sleep 10
  done
  return 1
}

up dist/releases/PlanQuest-2.9.13-setup.exe PlanQuest-2.9.13-setup.exe
up dist/PlanQuest-win64-portable.zip PlanQuest-win64-portable.zip
up dist/releases/PlanQuest-win64-portable-backup.zip PlanQuest-win64-portable-backup.zip
up dist/version.json version.json
echo "[$(date '+%H:%M:%S')] ALL DONE"
