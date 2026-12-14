#!/usr/bin/env python3
"""Generate the raster board textures used by js/presets.js (assets/boards/*.jpg).

    python3 tools/make_boards.py            # writes assets/boards/<id>.jpg (1920x1080)

Pure procedural noise (numpy + Pillow), no external art. Every texture is subtle so ink stays readable,
the edges wrap (noise is generated on a periodic lattice) so they tile reasonably, and each file is
kept under 400 KB. Re-run after tweaking; output is deterministic (fixed seeds).
"""
import os
import numpy as np
from PIL import Image, ImageFilter

W, H = 1920, 1080
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, 'assets', 'boards')
MAX_BYTES = 400 * 1024


def hexrgb(h):
    h = h.lstrip('#'); return np.array([int(h[i:i + 2], 16) for i in (0, 2, 4)], np.float32)


def periodic_noise(rng, cell, w=W, h=H):
    """Smooth value noise on a wrapping lattice, range ~[-1, 1]."""
    gw, gh = max(2, round(w / cell)), max(2, round(h / cell))
    g = rng.standard_normal((gh, gw)).astype(np.float32)
    g = np.pad(g, 2, mode='wrap')                      # wrap so left/right + top/bottom match
    cw, ch = w / gw, h / gh
    big = Image.fromarray(g).resize((int(round((gw + 4) * cw)), int(round((gh + 4) * ch))), Image.BICUBIC)
    a = np.asarray(big)
    ox, oy = int(round(2 * cw)), int(round(2 * ch))
    a = a[oy:oy + h, ox:ox + w]
    return a / (np.abs(a).max() + 1e-6)


def fbm(rng, base_cell, octaves=4, persistence=0.5):
    out = np.zeros((H, W), np.float32); amp = 1.0; tot = 0.0; cell = base_cell
    for _ in range(octaves):
        out += amp * periodic_noise(rng, cell); tot += amp; amp *= persistence; cell = max(2, cell / 2)
    return out / tot


def grain(rng, amount):
    return rng.standard_normal((H, W)).astype(np.float32) * amount


def vignette(strength):
    y, x = np.mgrid[0:H, 0:W].astype(np.float32)
    d = np.sqrt(((x - W / 2) / (W / 2)) ** 2 + ((y - H / 2) / (H / 2)) ** 2) / np.sqrt(2)
    return 1.0 - strength * np.clip(d, 0, 1) ** 2.2


def streaks(rng, n, length, thick, horizontal=True):
    """Soft eraser / fibre streaks as a 0..1 mask."""
    m = Image.new('L', (W, H), 0); px = np.zeros((H, W), np.float32)
    for _ in range(n):
        x0, y0 = rng.integers(0, W), rng.integers(0, H)
        L = int(rng.uniform(.4, 1) * length); t = max(1, int(rng.uniform(.5, 1) * thick))
        if horizontal:
            ys = slice(y0, min(H, y0 + t)); xs = slice(x0, min(W, x0 + L))
        else:
            ys = slice(y0, min(H, y0 + L)); xs = slice(x0, min(W, x0 + t))
        px[ys, xs] += rng.uniform(.3, 1)
    im = Image.fromarray(np.clip(px * 255, 0, 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(thick * 1.2))
    return np.asarray(im).astype(np.float32) / 255


def compose(base, lum, tint=None):
    """base colour + per-pixel luminance offset (in 0..255 units), optional colour tint layer."""
    img = np.broadcast_to(base, (H, W, 3)).astype(np.float32).copy()
    img += lum[..., None]
    if tint is not None: img += tint
    return np.clip(img, 0, 255)


def lines_mask(step, offset, width, axis):
    m = np.zeros((H, W), np.float32)
    n = H if axis == 'h' else W
    for p in np.arange(offset, n, step):
        p = int(round(p))
        if axis == 'h': m[p:p + width, :] = 1
        else: m[:, p:p + width] = 1
    return m


def overlay(img, mask, rgb, alpha):
    a = (mask * alpha)[..., None]
    return img * (1 - a) + hexrgb(rgb) * a


def save(img, name, q=84):
    path = os.path.join(OUT, name)
    im = Image.fromarray(np.clip(img, 0, 255).astype(np.uint8))
    while True:
        im.save(path, 'JPEG', quality=q, optimize=True, progressive=True, subsampling=0 if q >= 88 else 2)
        if os.path.getsize(path) <= MAX_BYTES or q <= 50: break
        q -= 4
    print(f'{name:28s} {os.path.getsize(path) // 1024:4d} KB  q={q}')


def main():
    os.makedirs(OUT, exist_ok=True)

    # pro-whiteboard: bright melamine, faint ghosting of old marker, slight sheen + edge falloff
    r = np.random.default_rng(11)
    lum = fbm(r, 420, 3) * 3.0 + grain(r, 1.2)
    ghost = streaks(r, 40, 520, 18) * 4.5
    sheen = periodic_noise(r, 900) * 3
    img = compose(hexrgb('#F5F5F2'), lum - ghost + sheen)
    img *= vignette(0.07)[..., None]
    save(img, 'pro-whiteboard.jpg')

    # chalkboard: green-black slate with chalk dust clouds and eraser swipes
    r = np.random.default_rng(22)
    dust = np.clip(fbm(r, 360, 5), 0, None) * 16
    swipe = streaks(r, 26, 700, 60) * 10
    lum = dust + swipe + fbm(r, 60, 3) * 3 + grain(r, 3.0)
    img = compose(hexrgb('#22382D'), lum, tint=None)
    img *= vignette(0.28)[..., None]
    save(img, 'chalkboard.jpg')

    # blackboard: neutral charcoal slate, finer dust
    r = np.random.default_rng(33)
    dust = np.clip(fbm(r, 300, 5), 0, None) * 13
    swipe = streaks(r, 22, 640, 50) * 8
    lum = dust + swipe + fbm(r, 50, 3) * 2.5 + grain(r, 2.6)
    img = compose(hexrgb('#1E2023'), lum)
    img *= vignette(0.30)[..., None]
    save(img, 'blackboard.jpg')

    # glassboard: dark smoked glass, diagonal reflection band, faint smudges, cool tint
    r = np.random.default_rng(44)
    y, x = np.mgrid[0:H, 0:W].astype(np.float32)
    band = np.exp(-(((x * 0.55 + y) - 820) / 260) ** 2) * 9 + np.exp(-(((x * 0.55 + y) - 1350) / 90) ** 2) * 4
    smudge = np.clip(fbm(r, 260, 4), 0, None) * 5
    lum = band + smudge + grain(r, 1.4)
    img = compose(hexrgb('#0C1118'), lum)
    glow = np.exp(-(((x - W * .5) / (W * .7)) ** 2 + ((y - H * .45) / (H * .8)) ** 2))[..., None] * hexrgb('#1A2A48') * 0.35
    img = np.clip(img + glow, 0, 255) * vignette(0.35)[..., None]
    save(img, 'glassboard.jpg')

    # notebook: warm paper, blue rules every 54 px, red margin line, light grain
    r = np.random.default_rng(55)
    lum = fbm(r, 380, 4) * 4 + grain(r, 2.2)
    img = compose(hexrgb('#FBF8EF'), lum)
    rules = lines_mask(54, 162, 2, 'h')
    rules *= (0.85 + 0.15 * periodic_noise(r, 120))           # slightly uneven print
    img = overlay(img, rules, '#7FA3D6', 0.55)
    img = overlay(img, lines_mask(10_000, 228, 2, 'v') + lines_mask(10_000, 234, 1, 'v'), '#E0626A', 0.7)
    img *= vignette(0.08)[..., None]
    save(img, 'notebook.jpg')

    # blueprint: cyanotype blue, minor 30 px / major 150 px grid in white, mottled exposure
    r = np.random.default_rng(66)
    lum = fbm(r, 420, 4) * 7 + grain(r, 2.0)
    img = compose(hexrgb('#1D4C88'), lum)
    img = overlay(img, np.clip(lines_mask(30, 0, 1, 'h') + lines_mask(30, 0, 1, 'v'), 0, 1), '#FFFFFF', 0.08)
    img = overlay(img, np.clip(lines_mask(150, 0, 2, 'h') + lines_mask(150, 0, 2, 'v'), 0, 1), '#FFFFFF', 0.16)
    img *= vignette(0.25)[..., None]
    save(img, 'blueprint.jpg')

    # kraft: brown wrapping paper, fibres + blotchy pulp
    r = np.random.default_rng(77)
    pulp = fbm(r, 220, 5) * 9
    fib = streaks(r, 900, 120, 2) * 14 - streaks(r, 700, 90, 2) * 12
    lum = pulp + fib + grain(r, 4.5)
    img = compose(hexrgb('#B98A5C'), lum)
    img *= vignette(0.18)[..., None]
    save(img, 'kraft.jpg')

    # edu-made-fun: cream paper, faint hot-pink dot grid, soft yellow + pink corner blushes (brand #F0509A / #FFD94A)
    r = np.random.default_rng(88)
    lum = fbm(r, 380, 3) * 2.5 + grain(r, 1.6)
    img = compose(hexrgb('#FFF8EC'), lum)
    y, x = np.mgrid[0:H, 0:W].astype(np.float32)
    dots = (((x % 48) - 24) ** 2 + ((y % 48) - 24) ** 2 <= 9).astype(np.float32)
    img = overlay(img, dots, '#F0509A', 0.16)
    blush_y = np.exp(-((x / (W * .35)) ** 2 + (y / (H * .45)) ** 2))
    blush_p = np.exp(-(((W - x) / (W * .35)) ** 2 + ((H - y) / (H * .45)) ** 2))
    img = overlay(img, blush_y, '#FFD94A', 0.30)
    img = overlay(img, blush_p, '#F0509A', 0.16)
    save(img, 'edu-made-fun.jpg')


if __name__ == '__main__':
    main()
