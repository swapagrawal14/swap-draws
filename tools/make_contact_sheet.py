#!/usr/bin/env python3
"""Render docs/screenshots/presets.png: one tile per board preset in js/presets.js
(texture + title/body/label in the preset fonts and ink, accents, caption style, hand).

    python3 tools/make_contact_sheet.py      (needs: pillow, numpy, fonttools, brotli)
"""
import io, json, os, re, subprocess, math
from PIL import Image, ImageDraw, ImageFont
from fontTools.ttLib import TTFont

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
TW, TH = 960, 540
COLS = 2
OUT = os.path.join(ROOT, 'docs', 'screenshots', 'presets.png')

FONT_FILES = {
    ('Caveat', 600): 'Caveat-600-normal', ('Caveat', 700): 'Caveat-700-normal',
    ('Patrick Hand', 400): 'PatrickHand-400-normal', ('Permanent Marker', 400): 'PermanentMarker-400-normal',
    ('Shadows Into Light Two', 400): 'ShadowsIntoLightTwo-400-normal',
    ('Kalam', 400): 'Kalam-400-normal', ('Kalam', 700): 'Kalam-700-normal',
    ('Nunito', 700): 'Nunito-700-normal', ('DM Sans', 500): 'DMSans-500-normal', ('DM Sans', 700): 'DMSans-700-normal',
    ('Space Mono', 400): 'SpaceMono-400-normal', ('Space Mono', 700): 'SpaceMono-700-normal',
    ('Merriweather', 700): 'Merriweather-700-normal',
}
_ttf_cache = {}


def font(family, weight, size):
    key = (family, weight)
    if key not in _ttf_cache:
        t = TTFont(os.path.join(ROOT, 'assets', 'fonts', FONT_FILES[key] + '.woff2'))
        t.flavor = None; b = io.BytesIO(); t.save(b); _ttf_cache[key] = b.getvalue()
    return ImageFont.truetype(io.BytesIO(_ttf_cache[key]), size)


def load_presets():
    js = ("global.window={};require(%r);const P=window.SD.presets;"
          "console.log(JSON.stringify({presets:P.ids.map(i=>P.get(i)),hands:P.extraHands}))") % os.path.join(ROOT, 'js', 'presets.js')
    return json.loads(subprocess.check_output(['node', '-e', js]))


def rgba(h, a=1.0):
    h = h.lstrip('#'); return tuple(int(h[i:i + 2], 16) for i in (0, 2, 4)) + (int(255 * a),)


def tile(p, hands):
    bg = Image.open(os.path.join(ROOT, p['background']['texture'])).convert('RGBA').resize((TW, TH), Image.LANCZOS)
    ov = Image.new('RGBA', (TW, TH), (0, 0, 0, 0)); d = ImageDraw.Draw(ov)
    ink = rgba(p['ink']); lw = max(2, round(4 * p['lineWidthScale']))
    f = p['fonts']; ac = p['accents']; cap = p['caption']
    ft = font(f['title']['family'], f['title']['weight'], 64)
    fb = font(f['body']['family'], f['body']['weight'], 34)
    fl = font(f['label']['family'], f['label']['weight'], 28)
    x0 = 70 if p['id'] != 'notebook' else 150
    # highlighter swatch behind the title word
    tb = d.textbbox((x0, 56), p['name'], font=ft)
    d.rectangle((tb[0] - 6, tb[1] + (tb[3] - tb[1]) * 0.45, tb[2] + 6, tb[3] + 8), fill=rgba(ac['highlighter'], ac['highlighterAlpha']))
    bgc = Image.alpha_composite(bg, ov); ov = Image.new('RGBA', (TW, TH), (0, 0, 0, 0)); d = ImageDraw.Draw(ov)
    d.text((x0, 56), p['name'], font=ft, fill=ink)
    d.text((x0, 168), 'Body text: how a tooth decays', font=fb, fill=ink)
    d.text((x0, 222), f"{f['title']['family']} / {f['body']['family']} / {f['label']['family']}", font=fl, fill=ink)
    # ink sample: circle + arrow, accent underline
    cx, cy = 230 if p['id'] != 'notebook' else 300, 350
    d.ellipse((cx - 70, cy - 70, cx + 70, cy + 70), outline=ink, width=lw)
    d.line((cx + 110, cy, cx + 280, cy), fill=ink, width=lw)
    d.line((cx + 250, cy - 24, cx + 282, cy, cx + 250, cy + 24), fill=ink, width=lw, joint='curve')
    d.text((cx - 40, cy - 30), 'idea', font=fl, fill=rgba(ac['marker']))
    pts = [(x0 + i * 10, 268 + 5 * math.sin(i * 0.9)) for i in range(0, 46)]
    d.line(pts, fill=rgba(ac['marker']), width=max(3, lw))
    # swatches
    for i, c in enumerate([p['ink'], ac['marker'], ac['highlighter'], ac['secondary']]):
        d.rounded_rectangle((TW - 70 - i * 46, 30, TW - 34 - i * 46, 66), 8, fill=rgba(c), outline=(0, 0, 0, 90), width=1)
    out = Image.alpha_composite(bgc, ov)
    # hand at the arrow tip (extra hands only; core ids shown as a label)
    hid = p['hand']['default']
    if hid in hands:
        h = hands[hid]; him = Image.open(os.path.join(ROOT, h['file'])).convert('RGBA')
        s = (TH * 1.0667) / h['h']
        him = him.resize((round(h['w'] * s), round(h['h'] * s)), Image.LANCZOS)
        tx, ty = cx + 282, cy
        layer = Image.new('RGBA', (TW, TH), (0, 0, 0, 0))
        layer.paste(him, (round(tx - h['tipX'] * s), round(ty - h['tipY'] * s)), him)
        out = Image.alpha_composite(out, layer)
    # caption bar (drawn last, over the hand, as captions are in the video)
    ov = Image.new('RGBA', (TW, TH), (0, 0, 0, 0)); d = ImageDraw.Draw(ov)
    fc = font(cap['font'], cap['weight'], 40)
    txt = 'Captions look like this'
    cw = d.textbbox((0, 0), txt, font=fc); w = cw[2] - cw[0]
    cxp = (TW - w) // 2; cyp = TH - 100
    if cap.get('boxAlpha', 0) > 0:
        d.rounded_rectangle((cxp - 22, cyp - 8, cxp + w + 22, cyp + 58), 14, fill=rgba(cap['box'], cap['boxAlpha']))
    d.text((cxp, cyp), txt, font=fc, fill=rgba(cap['fill']), stroke_width=max(1, round(40 * cap['outlineWidth'])), stroke_fill=rgba(cap['outline']))
    hb = d.textbbox((cxp, cyp), 'Captions', font=fc)
    out = Image.alpha_composite(out, ov)
    hl = Image.new('RGBA', (TW, TH), (0, 0, 0, 0)); hd = ImageDraw.Draw(hl)
    hd.rounded_rectangle((hb[0] - 6, hb[1] - 4, hb[2] + 6, hb[3] + 6), 8, fill=rgba(cap['highlight']))
    hd.text((cxp, cyp), 'Captions', font=fc, fill=rgba(cap['highlightText']))
    out = Image.alpha_composite(out, hl)
    # id tag
    tg = ImageDraw.Draw(out); fm = font('Space Mono', 400, 20)
    lbl = f"{p['id']}  |  hand: {hid}  |  sfx: {p['sfx']['hint']}"
    bb = tg.textbbox((0, 0), lbl, font=fm)
    tg.rounded_rectangle((12, TH - 36, 24 + bb[2], TH - 8), 6, fill=(0, 0, 0, 150))
    tg.text((18, TH - 34), lbl, font=fm, fill=(255, 255, 255, 255))
    return out


def main():
    data = load_presets(); P = data['presets']; hands = data['hands']
    rows = math.ceil(len(P) / COLS); gap = 16
    sheet = Image.new('RGB', (COLS * TW + (COLS + 1) * gap, rows * TH + (rows + 1) * gap), (40, 40, 44))
    for i, p in enumerate(P):
        t = tile(p, hands).convert('RGB')
        sheet.paste(t, (gap + (i % COLS) * (TW + gap), gap + (i // COLS) * (TH + gap)))
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    sheet = sheet.resize((sheet.width * 3 // 4, sheet.height * 3 // 4), Image.LANCZOS)  # full colour, 75% to keep the repo light
    sheet.save(OUT, optimize=True)
    print(OUT, sheet.size, os.path.getsize(OUT) // 1024, 'KB')


if __name__ == '__main__':
    main()
