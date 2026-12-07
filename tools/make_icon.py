# -*- coding: utf-8 -*-
"""把用户提供的白色对勾图做成全套站点图标：品牌渐变圆角底 + 白勾。
输出：icon.svg / icon-192.png / icon-512.png / apple-touch-icon.png / favicon-32.png / favicon.ico
"""
import base64
import io
import os

from PIL import Image, ImageDraw

SRC = r'C:\Users\18824\Downloads\编辑图-2.png'
OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'docs')
W = H = 512

src = Image.open(SRC).convert('RGBA')
alpha = src.getchannel('A')
bbox = alpha.getbbox()
print('对勾实际范围:', bbox, '原图:', src.size)

# 渐变底（#7e7cff -> #28b7d4，对角）
grad = Image.new('RGBA', (W, H))
px = grad.load()
for y in range(H):
    for x in range(W):
        t = (x / W) * 0.5 + (y / H) * 0.5
        r = int(0x7e + (0x28 - 0x7e) * t)
        g = int(0x7c + (0xb7 - 0x7c) * t)
        b = int(0xff + (0xd4 - 0xff) * t)
        px[x, y] = (r, g, b, 255)

mask = Image.new('L', (W, H), 0)
ImageDraw.Draw(mask).rounded_rectangle([0, 0, W - 1, H - 1], radius=118, fill=255)
base = Image.composite(grad, Image.new('RGBA', (W, H), (0, 0, 0, 0)), mask)

# 白勾：按原图 alpha 裁出形状，等比缩放后居中
check = src.crop(bbox)
target_w = int(W * 0.56)
scale = target_w / check.width
check_r = check.resize((target_w, max(1, int(check.height * scale))), Image.LANCZOS)
check_white = Image.new('RGBA', check_r.size, (255, 255, 255, 255))
check_white.putalpha(check_r.getchannel('A'))
pos = ((W - check_r.width) // 2, (H - check_r.height) // 2)
base.alpha_composite(check_white, pos)
print('对勾落位:', pos, '尺寸:', check_r.size)

base.save(os.path.join(OUT, 'icon-512.png'))
base.resize((192, 192), Image.LANCZOS).save(os.path.join(OUT, 'icon-192.png'))
base.resize((180, 180), Image.LANCZOS).save(os.path.join(OUT, 'apple-touch-icon.png'))
base.resize((32, 32), Image.LANCZOS).save(os.path.join(OUT, 'favicon-32.png'))
base.save(os.path.join(OUT, 'favicon.ico'), sizes=[(16, 16), (32, 32), (48, 48)])

# icon.svg：矢量渐变底 + 内嵌白勾位图（形状与原图完全一致）
buf = io.BytesIO()
check_white.save(buf, 'PNG')
b64 = base64.b64encode(buf.getvalue()).decode('ascii')
svg = (
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">\n'
    '  <defs>\n'
    '    <linearGradient id="pq" x1="0" y1="0" x2="1" y2="1">\n'
    '      <stop offset="0" stop-color="#7e7cff"/>\n'
    '      <stop offset="1" stop-color="#28b7d4"/>\n'
    '    </linearGradient>\n'
    '  </defs>\n'
    '  <rect width="512" height="512" rx="118" fill="url(#pq)"/>\n'
    '  <image x="%d" y="%d" width="%d" height="%d" href="data:image/png;base64,%s"/>\n'
    '</svg>\n'
) % (pos[0], pos[1], check_r.width, check_r.height, b64)
with open(os.path.join(OUT, 'icon.svg'), 'w', encoding='utf-8') as f:
    f.write(svg)

for name in ['icon.svg', 'icon-512.png', 'icon-192.png', 'apple-touch-icon.png', 'favicon-32.png', 'favicon.ico']:
    p = os.path.join(OUT, name)
    print('%-22s %d bytes' % (name, os.path.getsize(p)))
