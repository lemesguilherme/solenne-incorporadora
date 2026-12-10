# Prancha antes/depois de cada emenda (troca entre vídeos e troca quadro ↔ imagem de repouso).
# Para cada uma: quadros em volta, vídeo bruto (antes) e site (depois), num recorte ampliado 2×;
# a imagem de repouso (2720) ao lado do quadro do site; e as curvas por quadro de
#   - salto: diferença média entre quadros vizinhos (o "pop" de uma emenda aparece como um pico)
#   - nitidez: energia de alta frequência
#   - cor: média L*a*b*
# Saída: out/emenda_<nome>.jpg e out/emendas.json.  Uso: python -X utf8 scripts/prancha_emendas.py
import json
import os

import cv2
import numpy as np
from PIL import Image, ImageDraw, ImageFont

GEN = json.load(open("src/generated.json"))
VIDEOS = {
    "c1": "assets/video/cena1_maquete_vira_torre_1080p.mp4",
    "c2": "assets/video/cena2_drone_entra_cobertura_1080p.mp4",
    "c3": "assets/video/cena3_sobe_escada_piscina_noite_1080p.mp4",
}
FONT = "C:/Windows/Fonts/arial.ttf"
WIN = 10  # quadros de cada lado
# nome, quadro do repouso (1-based no site), recorte de detalhe (x, y, w, h em 1920)
EMENDAS = [
    ("kf01_hero", 1, (1000, 80, 420, 300), "Repouso do hero: quadro do site ↔ imagem de repouso (keyframe 01)"),
    ("kf01b_t1", 57, (1000, 80, 420, 300), "Camada da maquete na T1: quadro 57 ↔ imagem de repouso em 2720 (keyframe 01 alinhado)"),
    ("c1_c2", 154, (1000, 150, 420, 300), "Emenda cena 1 → cena 2 (keyframe 02, repouso da obra)"),
    ("c2_c3", 318, (1100, 250, 420, 300), "Emenda cena 2 → cena 3 (keyframe 03, repouso da sala)"),
    ("kf04_rooftop", 493, (700, 560, 420, 300), "Repouso final: quadro do site ↔ imagem de repouso (keyframe 04)"),
]


def seq():
    out = []
    for s in GEN["frames"]["segments"]:
        a, b = s["src"]
        out += [(s["video"], n) for n in range(a, b + 1)]
    return out


SEQ = seq()


def raw_frames(keys):
    by = {}
    for v, n in keys:
        by.setdefault(v, set()).add(n)
    got = {}
    for v, ns in by.items():
        cap = cv2.VideoCapture(VIDEOS[v])
        n = 0
        while n <= max(ns):
            ok, im = cap.read()
            if not ok:
                break
            if n in ns:
                got[(v, n)] = im
            n += 1
    return got


def site(g):
    return cv2.imread(f"public/frames/{g:04d}.webp")


def gray(im):
    return cv2.cvtColor(im, cv2.COLOR_BGR2GRAY).astype(np.float32)


def jump(a, b):
    return float(np.abs(gray(a) - gray(b)).mean())


def hf(im):
    g = gray(im)
    return float(np.abs(g - cv2.GaussianBlur(g, (0, 0), 1.2)).mean())


def lab(im):
    return [round(float(x), 2) for x in cv2.cvtColor(im, cv2.COLOR_BGR2LAB).reshape(-1, 3).astype(np.float32).mean(0)]


def crop2(im, r):
    x, y, w, h = r
    return cv2.resize(im[y:y + h, x:x + w], (w * 2 // 2, h * 2 // 2), interpolation=cv2.INTER_NEAREST)


def chart(series, labels, colors, title, w=560, h=200, mark=None):
    img = Image.new("RGB", (w, h), (247, 246, 242))
    d = ImageDraw.Draw(img)
    f = ImageFont.truetype(FONT, 14)
    d.text((10, 6), title, fill=(30, 30, 30), font=f)
    vals = [v for s in series for v in s if v is not None]
    lo, hi = min(vals), max(vals)
    pad = (hi - lo) * 0.15 or 1
    lo, hi = lo - pad, hi + pad
    n = max(len(s) for s in series)
    X = lambda i: 40 + i * (w - 60) / max(1, n - 1)
    Y = lambda v: h - 26 - (v - lo) / (hi - lo) * (h - 60)
    if mark is not None:
        d.line([(X(mark), 28), (X(mark), h - 24)], fill=(200, 160, 100), width=1)
    for s, c, lb in zip(series, colors, labels):
        pts = [(X(i), Y(v)) for i, v in enumerate(s) if v is not None]
        d.line(pts, fill=c, width=2)
        for p in pts:
            d.ellipse([p[0] - 2, p[1] - 2, p[0] + 2, p[1] + 2], fill=c)
    for k, (c, lb) in enumerate(zip(colors, labels)):
        d.rectangle([w - 210, 8 + k * 18, w - 198, 18 + k * 18], fill=c)
        d.text((w - 192, 5 + k * 18), lb, fill=(30, 30, 30), font=f)
    d.text((6, h - 20), f"{lo:.2f}", fill=(110, 110, 110), font=ImageFont.truetype(FONT, 11))
    d.text((6, 30), f"{hi:.2f}", fill=(110, 110, 110), font=ImageFont.truetype(FONT, 11))
    return img


def main():
    os.makedirs("out", exist_ok=True)
    report = {}
    stills = {s["frame"]: s for s in GEN["stills"]}
    for nome, g, region, titulo in EMENDAS:
        gs = [k for k in range(g - WIN, g + WIN + 1) if 1 <= k <= len(SEQ)]
        # sequência bruta original: os mesmos quadros, mas com o quadro repetido da emenda (c2/0, c3/0)
        raw_keys = []
        for k in gs:
            v, n = SEQ[k - 1]
            if n == 1 and v != "c1" and k > 1 and SEQ[k - 2][0] != v:
                raw_keys.append((v, 0))
            raw_keys.append((v, n))
        raw = raw_frames(raw_keys)
        raw_seq = [raw[k] for k in raw_keys]
        site_seq = [site(k) for k in gs]
        mk = gs.index(g)
        rj = [None] + [jump(raw_seq[i - 1], raw_seq[i]) for i in range(1, len(raw_seq))]
        sj = [None] + [jump(site_seq[i - 1], site_seq[i]) for i in range(1, len(site_seq))]
        rh = [hf(x) for x in raw_seq]
        sh = [hf(x) for x in site_seq]
        rl = [lab(x)[0] for x in raw_seq]
        sl = [lab(x)[0] for x in site_seq]

        # troca quadro ↔ repouso
        st = stills[g]
        big = cv2.imread("public" + st["file"])
        down = cv2.resize(big, (1920, 1080), interpolation=cv2.INTER_AREA)
        anchor = site_seq[mk]
        lp = lambda x: cv2.GaussianBlur(x.astype(np.float32), (0, 0), 4)
        swap = {
            "diferenca_tom_baixa_freq": round(float(np.abs(lp(down) - lp(anchor)).mean()), 3),
            "nitidez_quadro_1920": round(hf(anchor), 3),
            "nitidez_repouso_reduzido_1920": round(hf(down), 3),
            "cor_lab_quadro": lab(anchor),
            "cor_lab_repouso": lab(down),
        }
        # salto da emenda (vizinhos no site) contra a mediana dos saltos em volta
        def ratio(js, i):
            neigh = [x for k, x in enumerate(js) if x is not None and k != i and abs(k - i) <= 6]
            return round(js[i] / float(np.median(neigh)), 2) if js[i] is not None and neigh else None

        junction = None
        if g + 1 in gs and SEQ[g][0] != SEQ[g - 1][0]:
            i = gs.index(g + 1)
            ri = raw_keys.index((SEQ[g][0], 0))  # o quadro repetido do vídeo seguinte
            junction = {
                # no vídeo bruto: último quadro → primeiro do seguinte (que deveria ser idêntico)
                "salto_antes": round(rj[ri], 3),
                "razao_antes": ratio(rj, ri),
                # no site: último quadro → segundo do seguinte (o repetido saiu)
                "salto_depois": round(sj[i], 3),
                "razao_depois": ratio(sj, i),
            }
        report[nome] = {"repouso": g, "troca_repouso": swap, "emenda": junction,
                        "salto_site": sj, "nitidez_site": sh, "L_site": sl}

        # prancha
        f18 = ImageFont.truetype(FONT, 18)
        f13 = ImageFont.truetype(FONT, 13)
        pick = [k for k in range(max(0, mk - 3), min(len(gs), mk + 4))]
        tile = lambda im: Image.fromarray(cv2.cvtColor(crop2(im, region), cv2.COLOR_BGR2RGB))
        tw, th = region[2], region[3]
        W = max(7 * tw, 3 * 560) + 20
        Hh = 40 + 2 * (th + 26) + (th + 26) + 230 + 20
        board = Image.new("RGB", (W, Hh), (255, 255, 255))
        d = ImageDraw.Draw(board)
        d.text((10, 8), titulo, fill=(0, 0, 0), font=f18)
        y = 40
        for lbl, items in (("Antes (vídeo bruto)", [(raw_seq[raw_keys.index(SEQ[gs[k] - 1])], f"{SEQ[gs[k] - 1][0]}/{SEQ[gs[k] - 1][1]}") for k in pick]),
                           ("Depois (site)", [(site_seq[k], f"quadro {gs[k]}") for k in pick])):
            for j, (im, cap) in enumerate(items):
                board.paste(tile(im), (10 + j * tw, y + 20))
                d.text((14 + j * tw, y + 22), cap, fill=(255, 255, 255), font=f13, stroke_width=2, stroke_fill=(0, 0, 0))
            d.text((10, y), lbl, fill=(60, 60, 60), font=f13)
            y += th + 26
        # repouso
        x, yy, w, h = region
        k = big.shape[1] / 1920
        nat = big[int(yy * k):int((yy + h) * k), int(x * k):int((x + w) * k)]
        nat = cv2.resize(nat, (w, h), interpolation=cv2.INTER_AREA)
        d.text((10, y), "Troca no repouso: quadro do site (1920)  |  imagem de repouso reduzida a 1920  |  imagem de repouso em 2720 (recorte reduzido)", fill=(60, 60, 60), font=f13)
        for j, im in enumerate((anchor, down)):
            board.paste(tile(im), (10 + j * tw, y + 20))
        board.paste(Image.fromarray(cv2.cvtColor(nat, cv2.COLOR_BGR2RGB)), (10 + 2 * tw, y + 20))
        y += th + 26
        c1 = chart([rj[1:], sj[1:]], ["vídeo bruto", "site"], [(190, 80, 60), (40, 90, 160)], "Salto entre quadros vizinhos", mark=None)
        c2 = chart([rh, sh], ["vídeo bruto", "site"], [(190, 80, 60), (40, 90, 160)], "Nitidez (alta frequência)", mark=mk)
        c3 = chart([rl, sl], ["vídeo bruto", "site"], [(190, 80, 60), (40, 90, 160)], "Luminância média (L*)", mark=mk)
        for j, c in enumerate((c1, c2, c3)):
            board.paste(c, (10 + j * 570, y))
        board.save(f"out/emenda_{nome}.jpg", quality=88)
        print(nome, json.dumps({"troca": swap, "emenda": junction}, ensure_ascii=False))
    json.dump(report, open("out/emendas.json", "w"), indent=1, ensure_ascii=False)


if __name__ == "__main__":
    main()
