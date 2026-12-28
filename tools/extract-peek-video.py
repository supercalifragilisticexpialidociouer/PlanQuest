# -*- coding: utf-8 -*-
"""从用户提供的参考视频 MP4 中抠出透明背景的「阿刺探头」动画帧。

用法：python tools/extract-peek-video.py [视频路径]
输出：assets/logo/peek-video/f000.png .. fNNN.png、glow.png、meta.json

算法：颜色键（粉白身体/薄荷绿刺）+ 形态学开运算去图标边缘光晕条
      + 连通域筛选（主体 + 独立绿刺）+ 孔洞填充（眼睛/腮红）+ 边缘羽化。
"""
import os, sys, glob, json, subprocess, shutil, tempfile
from PIL import Image, ImageFilter

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, 'assets', 'logo', 'peek-video')
X0, Y0, X1, Y1 = 600, 250, 768, 700
W, H = X1 - X0, Y1 - Y0
EDGE = 3
STEP = 2          # 每 2 帧取 1 帧（24fps → 12fps）
START = 24        # 视频第 24 帧（1.0s）开始，此前为静止图标
FPS = 12

def ffmpeg_exe():
    try:
        import imageio_ffmpeg
        return imageio_ffmpeg.get_ffmpeg_exe()
    except Exception:
        for p in ('ffmpeg', 'ffmpeg.exe'):
            if shutil.which(p):
                try:
                    if subprocess.run([p, '-version'], capture_output=True).returncode == 0:
                        return p
                except Exception:
                    pass
    return None

def extract_frames(video, tmp):
    ff = ffmpeg_exe()
    if not ff:
        raise RuntimeError('未找到可用的 ffmpeg')
    subprocess.run([ff, '-y', '-hide_banner', '-loglevel', 'error',
                    '-i', video, '-fps_mode', 'passthrough',
                    os.path.join(tmp, 'f_%03d.png')], check=True)
    return sorted(glob.glob(os.path.join(tmp, 'f_*.png')))

def color_key(r, g, b, x):
    if x < EDGE: return False
    if r > 160 and g > 100 and b > 105: return True
    if g > 140 and g > r + 20 and g > b + 10: return True
    return False

def extract_char(path):
    im = Image.open(path).convert('RGB').crop((X0, Y0, X1, Y1))
    p = im.load()
    key = bytearray(W * H)
    for y in range(H):
        for x in range(W):
            r, g, b = p[x, y]
            if color_key(r, g, b, x): key[y * W + x] = 1
    def dilate(src):
        out = bytearray(W * H)
        for y in range(1, H - 1):
            for x in range(1, W - 1):
                i = y * W + x
                if src[i] or src[i-1] or src[i+1] or src[i-W] or src[i+W]: out[i] = 1
        return out
    def erode(src):
        out = bytearray(W * H)
        for y in range(1, H - 1):
            for x in range(1, W - 1):
                i = y * W + x
                if src[i] and src[i-1] and src[i+1] and src[i-W] and src[i+W]: out[i] = 1
        return out
    key = erode(dilate(dilate(key)))
    def erodeH(src, r=2):
        out = bytearray(W * H)
        for y in range(H):
            for x in range(r, W - r):
                ok = True
                for k in range(-r, r + 1):
                    if not src[y * W + x + k]: ok = False; break
                if ok: out[y * W + x] = 1
        return out
    def dilateH(src, r=2):
        out = bytearray(W * H)
        for y in range(H):
            for x in range(r, W - r):
                ok = False
                for k in range(-r, r + 1):
                    if src[y * W + x + k]: ok = True; break
                if ok: out[y * W + x] = 1
        return out
    key = dilateH(erodeH(key, 2), 2)
    seen = bytearray(W * H)
    comps = []
    for y in range(H):
        for x in range(W):
            i = y * W + x
            if not key[i] or seen[i]: continue
            comp = []; stack = [(x, y)]; seen[i] = 1
            minx = maxx = x
            while stack:
                cx, cy = stack.pop(); comp.append((cx, cy))
                minx = min(minx, cx); maxx = max(maxx, cx)
                for nx, ny in ((cx+1,cy),(cx-1,cy),(cx,cy+1),(cx,cy-1)):
                    if 0 <= nx < W and 0 <= ny < H:
                        ni = ny * W + nx
                        if key[ni] and not seen[ni]:
                            seen[ni] = 1; stack.append((nx, ny))
            comps.append((len(comp) * min(1.0, (maxx - minx + 1) / 24.0), comp))
    comps.sort(key=lambda t: -t[0])
    best = list(comps[0][1]) if comps else []
    for _, comp in comps[1:]:
        if len(comp) < 25: continue
        sr = sg = sb = 0
        for cx, cy in comp:
            r, g, b = p[cx, cy]; sr += r; sg += g; sb += b
        n = len(comp)
        if sg / n - sr / n > 40 and sg / n - sb / n > 25:
            best.extend(comp)
    if len(best) < 40: best = []
    solid = bytearray(W * H)
    for x, y in best: solid[y * W + x] = 1
    # 薄荷绿刺/顶叶 + 左下粉白刺根：直接并入，保证绿刺与脸自然相连
    for y in range(H):
        for x in range(EDGE, W):
            r, g, b = p[x, y]
            if g > 140 and g > r + 20 and g > b + 10:
                solid[y * W + x] = 1
            elif 250 <= y <= 340 and x <= 50 and r > 170 and g > 120 and b > 120:
                solid[y * W + x] = 1
    outside = bytearray(W * H)
    stack = []
    for x in range(W): stack.append((x, 0)); stack.append((x, H - 1))
    for y in range(H): stack.append((0, y)); stack.append((W - 1, y))
    while stack:
        x, y = stack.pop()
        if x < 0 or y < 0 or x >= W or y >= H: continue
        i = y * W + x
        if outside[i] or solid[i]: continue
        outside[i] = 1
        stack.append((x+1,y)); stack.append((x-1,y)); stack.append((x,y+1)); stack.append((x,y-1))
    for i in range(W * H):
        if not outside[i] and not solid[i]: solid[i] = 1
    alpha = Image.new('L', (W, H), 0)
    ap = alpha.load()
    for y in range(H):
        for x in range(W):
            if solid[y * W + x]: ap[x, y] = 255
    alpha = alpha.filter(ImageFilter.GaussianBlur(0.55))
    rgba = im.convert('RGBA'); rgba.putalpha(alpha)
    # 透明区域 RGB 清零，避免保存壁纸噪声、显著减小 PNG 体积
    rp = rgba.load(); ap = alpha.load()
    for y in range(H):
        for x in range(W):
            if ap[x, y] == 0: rp[x, y] = (0, 0, 0, 0)
    return rgba

def main():
    video = sys.argv[1] if len(sys.argv) > 1 else r'C:\Users\18824\Desktop\MP4.mp4'
    os.makedirs(OUT, exist_ok=True)
    with tempfile.TemporaryDirectory() as tmp:
        frames = extract_frames(video, tmp)
        print('video frames', len(frames))
        # 图标右缘暖光晕（以第 1 帧为背景，从探头帧提取稳定边缘光）
        base = Image.open(frames[0]).convert('RGB').crop((X0, Y0, X1, Y1))
        glow = Image.new('RGBA', (W, H), (0, 0, 0, 0))
        gp = glow.load()
        sample = Image.open(frames[min(40, len(frames)-1)]).convert('RGB').crop((X0, Y0, X1, Y1))
        sp, bp = sample.load(), base.load()
        for y in range(40, 360):
            for x in range(0, 20):
                r, g, b = sp[x, y]; br, bgg, bb = bp[x, y]
                d = max(abs(r - br), abs(g - bgg), abs(b - bb))
                # 暖米色光晕：偏暖、亮度中等、变化明显，排除粉白角色
                if 22 < d < 130 and r > 95 and g > 80 and r > b + 5 and r < 225 and not (r > 160 and g > 100 and b > 105):
                    a = int(min(150, (d - 20) * 2.2))
                    gp[x, y] = (min(255, r + 25), min(255, g + 25), min(255, b + 15), a)
        glow = glow.filter(ImageFilter.GaussianBlur(1.6))
        glow.save(os.path.join(OUT, 'glow.png'))
        n = 0
        for idx in range(START, min(len(frames), 124), STEP):
            rgba = extract_char(frames[idx])
            rgba.save(os.path.join(OUT, 'f%03d.png' % n), optimize=True)
            n += 1
        meta = {'fps': FPS, 'count': n, 'w': W, 'h': H,
                'iconRel': {'x': 0.9932, 'y': 0.3421, 'w': 0.3158, 'h': 0.8459},
                'source': os.path.basename(video)}
        with open(os.path.join(OUT, 'meta.json'), 'w', encoding='utf-8') as f:
            json.dump(meta, f, ensure_ascii=False, indent=2)
        print('peek frames', n, '->', OUT)

if __name__ == '__main__':
    main()
