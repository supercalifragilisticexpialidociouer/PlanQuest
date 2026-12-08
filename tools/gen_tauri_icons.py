#!/usr/bin/env python3
"""从 assets/icon.png 生成 Tauri 三端图标，只用 Python 标准库。"""
import os
import struct
import zlib

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, 'assets', 'icon.png')
OUT = os.path.join(ROOT, 'tauri-app', 'src-tauri', 'icons')


def read_png(path):
    data = open(path, 'rb').read()
    assert data[:8] == b'\x89PNG\r\n\x1a\n', 'not png'
    pos, idat = 8, b''
    w = h = bd = ct = comp = filt = inter = None
    while pos < len(data):
        ln = struct.unpack('>I', data[pos:pos + 4])[0]
        typ = data[pos + 4:pos + 8]
        chunk = data[pos + 8:pos + 8 + ln]
        pos += 12 + ln
        if typ == b'IHDR':
            w, h, bd, ct, comp, filt, inter = struct.unpack('>IIBBBBB', chunk)
        elif typ == b'IDAT':
            idat += chunk
        elif typ == b'IEND':
            break
    assert bd == 8 and ct == 6, 'expect 8bit RGBA'
    raw = zlib.decompress(idat)
    stride, bpp, rows, prev, i = w * 4, 4, [], bytearray(w * 4), 0
    for _ in range(h):
        f = raw[i]; i += 1
        cur = bytearray(raw[i:i + stride]); i += stride
        if f == 1:
            for x in range(bpp, stride):
                cur[x] = (cur[x] + cur[x - bpp]) & 255
        elif f == 2:
            for x in range(stride):
                cur[x] = (cur[x] + prev[x]) & 255
        elif f == 3:
            for x in range(stride):
                a = cur[x - bpp] if x >= bpp else 0
                cur[x] = (cur[x] + ((a + prev[x]) >> 1)) & 255
        elif f == 4:
            for x in range(stride):
                a = cur[x - bpp] if x >= bpp else 0
                b = prev[x]
                c = prev[x - bpp] if x >= bpp else 0
                p = a + b - c
                pa, pb, pc = abs(p - a), abs(p - b), abs(p - c)
                pr = a if pa <= pb and pa <= pc else (b if pb <= pc else c)
                cur[x] = (cur[x] + pr) & 255
        rows.append(bytes(cur))
        prev = cur
    return w, h, rows


def resize(rows, w, h, tw, th):
    out = []
    for y in range(th):
        sy = min(h - 1, y * h // th)
        row = rows[sy]
        out.append(b''.join(row[min(w - 1, x * w // tw) * 4: min(w - 1, x * w // tw) * 4 + 4] for x in range(tw)))
    return out


def png_chunk(typ, data):
    return struct.pack('>I', len(data)) + typ + data + struct.pack('>I', zlib.crc32(typ + data) & 0xffffffff)


def png_bytes(rows, w, h):
    raw = b''.join(b'\x00' + r for r in rows)
    return (b'\x89PNG\r\n\x1a\n'
            + png_chunk(b'IHDR', struct.pack('>IIBBBBB', w, h, 8, 6, 0, 0, 0))
            + png_chunk(b'IDAT', zlib.compress(raw, 9))
            + png_chunk(b'IEND', b''))


def ico_bytes(items):
    header = struct.pack('<HHH', 0, 1, len(items))
    offset = 6 + 16 * len(items)
    entries, datas = b'', b''
    for size, png in items:
        dim = size if size < 256 else 0
        entries += struct.pack('<BBBBHHII', dim, dim, 0, 0, 1, 32, len(png), offset)
        offset += len(png)
        datas += png
    return header + entries + datas


def icns_bytes(items):
    body = b''.join(typ + struct.pack('>I', len(png) + 8) + png for typ, png in items)
    return b'icns' + struct.pack('>I', len(body) + 8) + body


def main():
    w, h, rows = read_png(SRC)
    os.makedirs(OUT, exist_ok=True)
    sizes = [16, 32, 48, 64, 128, 256, 512]
    imgs = {s: png_bytes(resize(rows, w, h, s, s), s, s) for s in sizes}
    write = lambda name, data: open(os.path.join(OUT, name), 'wb').write(data)
    write('32x32.png', imgs[32])
    write('128x128.png', imgs[128])
    write('128x128@2x.png', imgs[256])
    write('icon.png', imgs[512])
    write('icon.ico', ico_bytes([(s, imgs[s]) for s in [16, 32, 48, 64, 128, 256]]))
    write('icon.icns', icns_bytes([
        (b'icp4', imgs[16]), (b'icp5', imgs[32]), (b'icp6', imgs[64]),
        (b'ic07', imgs[128]), (b'ic08', imgs[256]), (b'ic09', imgs[512]),
    ]))
    print('图标已生成:', OUT, sorted(os.listdir(OUT)))


if __name__ == '__main__':
    main()
