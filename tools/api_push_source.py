# -*- coding: utf-8 -*-
"""通过 GitHub API 把本地源码补推到远端 main，绕开 Windows git 的 schannel/TLS 中断。
用法：python tools/api_push_source.py [--dry-run]
"""
import base64
import json
import os
import subprocess
import sys
import urllib.error
import urllib.request

REPO = 'supercalifragilisticexpialidociouer/PlanQuest'
BASE = 'https://api.github.com'
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
TOKEN = open(os.path.join(ROOT, '.pq-gh-token'), encoding='utf-8').read().strip().replace('\r', '').replace('\n', '')
DRY = '--dry-run' in sys.argv


def git(*args):
    return subprocess.check_output(['git', *args], cwd=ROOT)


def api(method, path, payload=None, timeout=120):
    data = json.dumps(payload, ensure_ascii=False).encode('utf-8') if payload is not None else None
    req = urllib.request.Request(
        BASE + path, data=data, method=method,
        headers={
            'Authorization': 'Bearer ' + TOKEN,
            'Accept': 'application/vnd.github+json',
            'X-GitHub-Api-Version': '2022-11-28',
            'Content-Type': 'application/json; charset=utf-8',
            'User-Agent': 'PlanQuest-API-Push',
        },
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return json.load(r)
    except urllib.error.HTTPError as e:
        body = e.read().decode('utf-8', 'replace')
        print('HTTP ERROR %s: %s' % (e.code, body[:600]))
        raise


def main():
    # 远端当前 HEAD 与 tree
    remote = api('GET', '/repos/%s/commits/main' % REPO)
    base_sha = remote['sha']
    base_tree = remote['commit']['tree']['sha']
    print('远端 HEAD: %s (%s)' % (base_sha[:10], remote['commit']['message'].split('\n')[0]))
    print('base tree:', base_tree[:10])

    # 变更文件：共同祖先 e081d32 到 HEAD
    raw = git('diff', '--name-status', '-z', 'e081d32', 'HEAD')
    toks = raw.split(b'\x00')
    changes = []
    i = 0
    while i < len(toks):
        st = toks[i].decode('utf-8') if toks[i] else ''
        i += 1
        if not st:
            continue
        if st.startswith('R') or st.startswith('C'):
            i += 1  # 跳过 rename/copy 的第二个路径
            path = toks[i - 1].decode('utf-8')
            st = 'M'
        else:
            path = toks[i].decode('utf-8') if i < len(toks) else ''
            i += 1
        if st == 'D':
            continue
        changes.append((st, path))

    print('待提交文件: %d 个 (A=%d, M=%d)' % (
        len(changes), sum(1 for s, _ in changes if s == 'A'), sum(1 for s, _ in changes if s == 'M')))
    if DRY:
        for st, p in changes:
            print(' ', st, p)
        return

    tree_entries = []
    for idx, (st, path) in enumerate(changes, 1):
        full = os.path.join(ROOT, path)
        if not os.path.isfile(full):
            print('  跳过缺失文件:', path)
            continue
        content = open(full, 'rb').read()
        # 权限：从 git ls-tree 读取
        try:
            meta = git('ls-tree', 'HEAD', '--', path).decode('utf-8', 'replace').strip()
            mode = meta.split()[0] if meta else '100644'
        except Exception:
            mode = '100644'
        blob = api('POST', '/repos/%s/git/blobs' % REPO, {
            'content': base64.b64encode(content).decode('ascii'),
            'encoding': 'base64',
        })
        tree_entries.append({
            'path': path,
            'mode': mode,
            'type': 'blob',
            'sha': blob['sha'],
        })
        if idx % 10 == 0 or idx == len(changes):
            print('  已上传 blob %d/%d' % (idx, len(changes)))

    # 一次性建立新 tree
    new_tree = api('POST', '/repos/%s/git/trees' % REPO, {
        'base_tree': base_tree,
        'tree': tree_entries,
    })
    print('新 tree:', new_tree['sha'][:10])

    # 提交
    message = ('feat: 阶段任务面板五模块 + 里程扣费规则；护眼重启定时器修复；\n'
               '文档/下载页/版本清单同步（API 补推，共 %d 个文件）' % len(tree_entries))
    commit = api('POST', '/repos/%s/git/commits' % REPO, {
        'message': message,
        'tree': new_tree['sha'],
        'parents': [base_sha],
    })
    print('新 commit:', commit['sha'][:10])

    # 更新 main 引用
    ref = api('PATCH', '/repos/%s/git/refs/heads/main' % REPO, {
        'sha': commit['sha'],
        'force': False,
    })
    print('main 已更新 ->', ref['object']['sha'][:10])
    print('API 补推成功')


if __name__ == '__main__':
    main()
