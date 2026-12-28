#!/usr/bin/env python3
"""Generate the CMTrace Turbo app icon (PNG + multi-size ICO) with no dependencies."""
import os
import struct
import zlib

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "desktop", "icons")

BG = (0x25, 0x2B, 0x36, 255)        # Turbo Pascal Modern navy slate
EDGE = (0x3A, 0x43, 0x53, 255)
GOLD = (0xFF, 0xD7, 0x5F, 255)
CYAN = (0x7F, 0xD3, 0xFF, 255)


def seg_dist(px, py, x1, y1, x2, y2):
    dx, dy = x2 - x1, y2 - y1
    L = dx * dx + dy * dy
    t = 0.0 if L == 0 else max(0.0, min(1.0, ((px - x1) * dx + (py - y1) * dy) / L))
    qx, qy = x1 + t * dx, y1 + t * dy
    return ((px - qx) ** 2 + (py - qy) ** 2) ** 0.5


def blend(dst, src, a):
    return tuple(int(round(dst[i] * (1 - a) + src[i] * a)) for i in range(4))


def sample(u, v):
    """Colour at normalised position (0..1) with 4x4 supersampling applied by caller."""
    # rounded frame
    m = 0.035
    if u < m or v < m or u > 1 - m or v > 1 - m:
        return BG
    col = BG
    # terminal frame line
    border = 0.012
    if u < m + border or v < m + border or u > 1 - m - border or v > 1 - m - border:
        col = EDGE
    w = 0.075          # stroke half-width
    # ">" chevron
    d1 = seg_dist(u, v, 0.30, 0.30, 0.47, 0.50)
    d2 = seg_dist(u, v, 0.47, 0.50, 0.30, 0.70)
    # "_" bar
    d3 = seg_dist(u, v, 0.53, 0.70, 0.72, 0.70)
    for d, c in ((d1, GOLD), (d2, GOLD), (d3, CYAN)):
        if d < w:
            col = blend(col, c, 1.0)
        elif d < w + 0.012:
            col = blend(col, c, (w + 0.012 - d) / 0.012)
    return col


def render(size):
    ss = 4
    px = []
    for y in range(size):
        row = []
        for x in range(size):
            acc = [0, 0, 0, 0]
            for sy in range(ss):
                for sx in range(ss):
                    c = sample((x + (sx + 0.5) / ss) / size, (y + (sy + 0.5) / ss) / size)
                    for i in range(4):
                        acc[i] += c[i]
            n = ss * ss
            row.append(tuple(int(round(a / n)) for a in acc))
        px.append(row)
    return px


def png_bytes(size, pixels):
    raw = bytearray()
    for row in pixels:
        raw.append(0)
        for p in row:
            raw.extend(p[:4])
    def chunk(tag, data):
        return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)
    ihdr = struct.pack(">IIBBBBB", size, size, 8, 6, 0, 0, 0)
    return (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", ihdr)
            + chunk(b"IDAT", zlib.compress(bytes(raw), 9)) + chunk(b"IEND", b""))


def ico_bytes(images):
    # images: list of (size, png data)
    header = struct.pack("<HHH", 0, 1, len(images))
    entries, blobs = b"", b""
    offset = 6 + 16 * len(images)
    for size, data in images:
        dim = 0 if size >= 256 else size
        entries += struct.pack("<BBBBHHII", dim, dim, 0, 0, 1, 32, len(data), offset)
        blobs += data
        offset += len(data)
    return header + entries + blobs


def main():
    os.makedirs(OUT, exist_ok=True)
    sizes = [256, 128, 64, 48, 32, 16]
    pngs = {}
    for s in sizes + [512]:
        pngs[s] = png_bytes(s, render(s))
        print("rendered %dx%d" % (s, s))
    with open(os.path.join(OUT, "icon.png"), "wb") as f:
        f.write(pngs[512])
    with open(os.path.join(OUT, "icon.ico"), "wb") as f:
        f.write(ico_bytes([(s, pngs[s]) for s in sizes]))
    print("wrote", OUT)


if __name__ == "__main__":
    main()
