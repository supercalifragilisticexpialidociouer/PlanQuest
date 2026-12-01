# -*- coding: utf-8 -*-
"""流式上传 Release 资产（固定 Content-Length + TCP keepalive，避免 chunked 被 GitHub 拒绝）。

用法：python tools/upload-release-asset.py <asset_path> <asset_name> [release_tag]
token 从 .pq-gh-token 或环境变量 PQ_GH_TOKEN 读取。
"""
import json
import os
import sys
import time
import socket
import http.client
import urllib.request
import urllib.error
import urllib.parse

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
REPO = 'supercalifragilisticexpialidociouer/PlanQuest'
TAG = sys.argv[3] if len(sys.argv) > 3 else 'v2.9.11'
ASSET = sys.argv[1]
NAME = sys.argv[2] if len(sys.argv) > 2 else os.path.basename(ASSET)

token = os.environ.get('PQ_GH_TOKEN', '')
if not token:
    tf = os.path.join(ROOT, '.pq-gh-token')
    if os.path.isfile(tf):
        token = open(tf, encoding='utf-8').read().strip()
if not token:
    raise SystemExit('缺少 token')

req = urllib.request.Request(
    'https://api.github.com/repos/%s/releases/tags/%s' % (REPO, TAG),
    headers={'Authorization': 'Bearer ' + token, 'Accept': 'application/vnd.github+json',
             'User-Agent': 'PlanQuest-Uploader'})
with urllib.request.urlopen(req, timeout=60) as r:
    release = json.loads(r.read().decode('utf-8'))
rid = release['id']
print('release_id', rid, flush=True)

size = os.path.getsize(ASSET)
url = 'https://uploads.github.com/repos/%s/releases/%s/assets?name=%s' % (REPO, rid, urllib.parse.quote(NAME))

MAX_RETRY = 8
for attempt in range(1, MAX_RETRY + 1):
    try:
        # 整块读入内存并显式设置 Content-Length（GitHub 不接受 chunked 上传）
        print('  reading %d MB into memory (attempt %d)...' % (size // 1048576, attempt), flush=True)
        with open(ASSET, 'rb') as f:
            payload = f.read()

        req = urllib.request.Request(
            url, data=payload, method='POST',
            headers={'Authorization': 'Bearer ' + token,
                     'Accept': 'application/vnd.github+json',
                     'Content-Type': 'application/octet-stream',
                     'Content-Length': str(size),
                     'User-Agent': 'PlanQuest-Uploader'})
        # 启用 TCP keepalive
        class KeepAliveHandler(urllib.request.HTTPSHandler):
            def https_open(self, req):
                h = self.do_open(http.client.HTTPSConnection, req)
                try:
                    h.sock.setsockopt(socket.SOL_SOCKET, socket.SO_KEEPALIVE, 1)
                    if hasattr(socket, 'TCP_KEEPIDLE'):
                        h.sock.setsockopt(socket.IPPROTO_TCP, socket.TCP_KEEPIDLE, 30)
                    if hasattr(socket, 'TCP_KEEPINTVL'):
                        h.sock.setsockopt(socket.IPPROTO_TCP, socket.TCP_KEEPINTVL, 10)
                    if hasattr(socket, 'TCP_KEEPCNT'):
                        h.sock.setsockopt(socket.IPPROTO_TCP, socket.TCP_KEEPCNT, 5)
                except Exception:
                    pass
                return h
        opener = urllib.request.build_opener(KeepAliveHandler)
        with opener.open(req, timeout=600) as r:
            d = json.loads(r.read().decode('utf-8'))
        print('UPLOAD-OK', d['name'], d['size'], d['state'], flush=True)
        sys.exit(0)
    except Exception as e:
        print('UPLOAD-FAIL attempt %d: %s' % (attempt, e), flush=True)
        if attempt < MAX_RETRY:
            time.sleep(5)

print('UPLOAD-ABORT after %d attempts' % MAX_RETRY, flush=True)
sys.exit(1)
