#!/usr/bin/env bash
# v3.0.0 资产上传（幂等版）
#   1) 同名资产先删，不然 curl 会拿到 422 一直空转
#   2) 408/断流：删掉半截资产，整包重来（GitHub 不支持断点续传）
#   3) 直连，别走代理（代理会在 1.2MB 处 408）
set -u
cd "$(dirname "$0")/.." || exit 1
TOK=$(cat .pq-gh-token)
RID=$(cat .pq-rel-id)
BASE="https://uploads.github.com/repos/supercalifragilisticexpialidociouer/PlanQuest/releases/$RID/assets"
export HTTPS_PROXY= HTTP_PROXY= https_proxy= http_proxy=

del() { python tools/gh-del-asset.py "$1" >/dev/null 2>&1; }

up() { # $1=file $2=name
  local f="$1" name="$2"
  del "$name"
  for i in $(seq 1 12); do
    echo "[$(date '+%H:%M:%S')] $name attempt $i"
    code=$(curl -sS --http1.1 -X POST \
      -H "Authorization: Bearer $TOK" \
      -H "Accept: application/vnd.github+json" \
      -H "Content-Type: application/octet-stream" \
      --data-binary @"$f" --max-time 14400 \
      -o /tmp/up-body.json -w '%{http_code} %{speed_upload} %{time_total}' \
      "$BASE?name=$name")
    echo "[$(date '+%H:%M:%S')] $name -> $code"
    case "$code" in
      201*) echo "OK $name"; return 0 ;;
      422*) head -c 200 /tmp/up-body.json; echo; del "$name" ;;
      *)    head -c 200 /tmp/up-body.json; echo; del "$name" ;;
    esac
    sleep 8
  done
  echo "FAIL $name"
  return 1
}

up dist/version.json version.json
up "dist/releases/PlanQuest-安装助手.exe" PlanQuest-install-assistant.exe
up dist/releases/PlanQuest-3.0.0-setup.exe PlanQuest-3.0.0-setup.exe
up dist/PlanQuest-win64-portable.zip PlanQuest-win64-portable.zip
up dist/releases/PlanQuest-win64-portable-backup.zip PlanQuest-win64-portable-backup.zip
echo "ALL DONE"
