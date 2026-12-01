#!/usr/bin/env bash
# v3.0.0 资产上传：直连（代理会 408），失败整包重试
set -u
cd "$(dirname "$0")/.." || exit 1
TOK=$(cat .pq-gh-token)
RID=$(cat .pq-rel-id)
BASE="https://uploads.github.com/repos/supercalifragilisticexpialidociouer/PlanQuest/releases/$RID/assets"
export HTTPS_PROXY= HTTP_PROXY= https_proxy= http_proxy=

up() { # $1=local $2=name
  for i in 1 2 3 4 5 6 7 8; do
    echo "[$(date '+%H:%M:%S')] $2 attempt $i"
    code=$(curl -sS --http1.1 -X POST \
      -H "Authorization: Bearer $TOK" \
      -H "Accept: application/vnd.github+json" \
      -H "Content-Type: application/octet-stream" \
      --data-binary @"$1" --max-time 14400 \
      --speed-limit 8192 --speed-time 300 \
      -o /tmp/up-body.json -w '%{http_code} %{speed_upload} %{time_total}' \
      "$BASE?name=$2")
    echo "[$(date '+%H:%M:%S')] $2 -> $code"
    case "$code" in
      201*) echo "OK $2"; return 0 ;;
    esac
    head -c 300 /tmp/up-body.json; echo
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
    sleep 12
  done
  echo "FAIL $2"
  return 1
}

# 小件先上，链接能尽早可用；大件按体积从小到大
up dist/version.json version.json
up dist/releases/assistant-sources.txt assistant-sources.txt
up "dist/releases/PlanQuest-安装助手.exe" PlanQuest-install-assistant.exe
up dist/releases/PlanQuest-3.0.0-setup.exe PlanQuest-3.0.0-setup.exe
up dist/PlanQuest-win64-portable.zip PlanQuest-win64-portable.zip
echo "ALL DONE"
