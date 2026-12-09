#!/usr/bin/env bash
# GitHub -> Gitee incremental mirror sync for PlanQuest.
# Compares master HEAD and all tags first; clones/pushes only when needed.
set -uo pipefail

REPO_DIR="C:/Users/18824/WorkBuddy/2026-10-27-21-28-50/planquest"
GH_REPO="supercalifragilisticexpialidociouer/PlanQuest"
GH_URL="https://github.com/${GH_REPO}.git"
MAX_RETRY=3

cd "$REPO_DIR" || { echo "ERROR: cannot cd to $REPO_DIR" >&2; exit 1; }
GITEE_URL=$(git remote get-url gitee 2>/dev/null) || { echo "ERROR: gitee remote missing" >&2; exit 1; }
GH_TOKEN=$(tr -d '\r\n' < .pq-gh-token 2>/dev/null || true)

TMP=$(mktemp -d) || exit 1
trap 'rm -rf "$TMP"' EXIT

retry() {
  local n=$1; shift
  local i
  for ((i=1; i<=n; i++)); do
    if "$@" >"$TMP/retry.out" 2>"$TMP/retry.err"; then return 0; fi
    echo "WARN: attempt $i/$n failed: $(tail -1 "$TMP/retry.err")" >&2
  done
  return 1
}

# GitHub main HEAD: API first, ls-remote as fallback.
GH_HEAD=""
if [ -n "$GH_TOKEN" ]; then
  GH_HEAD=$(curl -s --max-time 20 -H "Authorization: Bearer $GH_TOKEN" \
    -H "Accept: application/vnd.github+json" \
    "https://api.github.com/repos/${GH_REPO}/branches/main" \
    | python -c 'import sys,json; print(json.load(sys.stdin).get("commit",{}).get("sha",""))' 2>/dev/null || true)
fi
if [ -z "$GH_HEAD" ]; then
  GH_HEAD=$(git ls-remote --heads "$GH_URL" refs/heads/main 2>/dev/null | awk 'NR==1{print $1}')
fi
[ -n "$GH_HEAD" ] || { echo "ERROR: cannot resolve GitHub main HEAD" >&2; exit 1; }

# Gitee master HEAD and tag lists (strip peeled ^{} entries).
GITEE_HEAD=$(retry "$MAX_RETRY" bash -c "git ls-remote --heads '$GITEE_URL' refs/heads/master" && cat "$TMP/retry.out" | awk 'NR==1{print $1}')
[ -n "$GITEE_HEAD" ] || { echo "ERROR: cannot resolve Gitee master HEAD" >&2; exit 1; }

GH_TAGS=$(retry "$MAX_RETRY" bash -c "git ls-remote --tags '$GH_URL'" && grep -v '\^{}' "$TMP/retry.out" | awk '{print $1" "$2}' | sort)
GITEE_TAGS=$(retry "$MAX_RETRY" bash -c "git ls-remote --tags '$GITEE_URL'" && grep -v '\^{}' "$TMP/retry.out" | awk '{print $1" "$2}' | sort)

if [ "$GH_HEAD" = "$GITEE_HEAD" ] && [ "$GH_TAGS" = "$GITEE_TAGS" ]; then
  echo "SKIP: Gitee 已是最新，无需克隆或推送"
  echo "HEAD: $GH_HEAD"
  exit 0
fi

echo "CHANGED: GitHub main=$GH_HEAD Gitee master=$GITEE_HEAD"
if [ "$GH_TAGS" != "$GITEE_TAGS" ]; then echo "CHANGED: tag 列表存在差异"; fi

# Full mirror clone only when something changed.
if ! retry "$MAX_RETRY" git clone --mirror "$GH_URL" "$TMP/repo.git"; then
  echo "ERROR: clone failed after $MAX_RETRY attempts" >&2
  tail -5 "$TMP/retry.err" >&2
  exit 1
fi

# Push master (mirror semantics: Gitee master must match GitHub main).
if ! retry "$MAX_RETRY" git --git-dir="$TMP/repo.git" push --force "$GITEE_URL" \
    refs/heads/main:refs/heads/master; then
  echo "ERROR: push master failed after $MAX_RETRY attempts" >&2
  tail -5 "$TMP/retry.err" >&2
  exit 1
fi

# Push tags only when they differ.
if [ "$GH_TAGS" != "$GITEE_TAGS" ]; then
  if ! retry "$MAX_RETRY" git --git-dir="$TMP/repo.git" push --force "$GITEE_URL" \
      '+refs/tags/*:refs/tags/*'; then
    echo "ERROR: push tags failed after $MAX_RETRY attempts" >&2
    tail -5 "$TMP/retry.err" >&2
    exit 1
  fi
fi

# Verify final state.
FINAL_HEAD=$(git ls-remote --heads "$GITEE_URL" refs/heads/master | awk 'NR==1{print $1}')
FINAL_TAGS=$(git ls-remote --tags "$GITEE_URL" | grep -v '\^{}' | awk '{print $1" "$2}' | sort)
if [ "$FINAL_HEAD" = "$GH_HEAD" ] && [ "$FINAL_TAGS" = "$GH_TAGS" ]; then
  echo "OK: Gitee master 与 GitHub main 一致"
  echo "HEAD: $FINAL_HEAD"
  exit 0
fi

echo "ERROR: verification failed: Gitee master=$FINAL_HEAD expected=$GH_HEAD" >&2
exit 1
