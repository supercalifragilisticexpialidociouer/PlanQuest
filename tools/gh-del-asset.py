#!/usr/bin/env python
# 删掉 release 上同名的（或没传完的）资产，避免上传时 422 already_exists 空转
import json, sys, urllib.request, os

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
TOK = open(os.path.join(ROOT, '.pq-gh-token')).read().strip()
RID = open(os.path.join(ROOT, '.pq-rel-id')).read().strip()
REPO = 'supercalifragilisticexpialidociouer/PlanQuest'
BASE = 'https://api.github.com/repos/%s' % REPO


def api(path, method='GET'):
    req = urllib.request.Request(
        BASE + path,
        method=method,
        headers={
            'Authorization': 'Bearer ' + TOK,
            'Accept': 'application/vnd.github+json',
            'User-Agent': 'PlanQuest',
        },
    )
    with urllib.request.urlopen(req, timeout=60) as r:
        body = r.read().decode()
        return json.loads(body) if body.strip() else {}


def main():
    want = set(sys.argv[1:])
    rel = api('/releases/%s' % RID)
    removed = []
    for a in rel.get('assets', []):
        if want and a['name'] not in want:
            continue
        if not want and a.get('state') == 'uploaded':
            continue
        api('/releases/assets/%s' % a['id'], 'DELETE')
        removed.append(a['name'])
    print(' '.join(removed) if removed else '')


if __name__ == '__main__':
    main()
