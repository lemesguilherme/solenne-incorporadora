# Nitidez de cada quadro do filme em relação à imagem de repouso mais próxima.
# Medida: variância do Laplaciano, com o quadro (public/frames-l, 2560) e o repouso (public/stills, 2720)
# reduzidos a 1920 × 1080, na metade central da imagem. O valor de cada quadro é a razão para o repouso
# mais próximo dentro do mesmo plano (nunca através de um corte); sem repouso no plano, o mais próximo.
# A razão compara imagens diferentes (a câmera andou): vale como ordem de grandeza por trecho, não como
# medida exata quadro a quadro. Longe do repouso a cena é outra (a escada escura contra a piscina, por
# exemplo) e a razão deixa de dizer algo. Por isso sai também o "fino": quanto do detalhe do quadro está
# na banda mais fina (variância do Laplaciano em 1920 dividida pela da mesma imagem em 960), que depende
# pouco do assunto; também em relação ao repouso mais próximo.
# Uso: python -X utf8 scripts/nitidez.py [--dir=public/frames-l] [--json=out/nitidez.json] [--faixas=1-57,58-135]
import json
import os
import sys

import cv2
import numpy as np

GEN = json.load(open("src/generated.json", encoding="utf-8"))
W, H = 1920, 1080
BOX = (slice(H // 4, 3 * H // 4), slice(W // 4, 3 * W // 4))


def arg(name, default):
    return next((a.split("=", 1)[1] for a in sys.argv if a.startswith(f"--{name}=")), default)


def sharp(path):
    im = cv2.imread(path, cv2.IMREAD_GRAYSCALE)
    if im is None:
        return None
    im = cv2.resize(im, (W, H), interpolation=cv2.INTER_AREA).astype(np.float32)
    half = cv2.resize(im, (W // 2, H // 2), interpolation=cv2.INTER_AREA)
    lap = float(cv2.Laplacian(im, cv2.CV_32F)[BOX].var())
    lap2 = float(cv2.Laplacian(half, cv2.CV_32F)[H // 8:3 * H // 8, W // 8:3 * W // 8].var())
    return lap, lap / max(1e-6, lap2)


def main():
    d = arg("dir", "public/frames-l")
    segs = GEN["frames"]["segments"]
    group, g = {}, 0
    for s in segs:
        g += s["cut"]
        for i in range(s["from"], s["to"] + 1):
            group[i] = g
    # referência: só as imagens de repouso dos keyframes. As âncoras de repouso (rest) têm textura natural,
    # com variância do Laplaciano menor que a do upscale, e mudariam a régua de um trecho para o outro
    refs = [s for s in GEN["stills"] if not s.get("rest")]
    stills = {s["frame"]: sharp("public" + s["file"]) for s in refs}
    names = {s["frame"]: s["name"] for s in refs}
    rows = {}
    for i in range(1, GEN["frames"]["count"] + 1):
        v = sharp(os.path.join(d, f"{i:04d}.webp"))
        if v is None:
            continue
        same = [f for f in stills if group[f] == group[i]] or list(stills)
        ref = min(same, key=lambda f: abs(f - i))
        rows[i] = {"lap": round(v[0], 2), "ref": names[ref], "ratio": round(v[0] / stills[ref][0], 3), "fine": round(v[1] / stills[ref][1], 3)}
    spans = arg("faixas", "")
    spans = [tuple(int(x) for x in p.split("-")) for p in spans.split(",")] if spans else [(s["from"], s["to"]) for s in segs]
    seg_of = lambda i: next(s["name"] for s in segs if s["from"] <= i <= s["to"])
    print(f"{d}: razão para o repouso mais próximo (variância do Laplaciano, 1920 × 1080, metade central)")
    for a, b in spans:
        r = [rows[i]["ratio"] for i in range(a, b + 1) if i in rows]
        if not r:
            continue
        fine = [rows[i]["fine"] for i in range(a, b + 1) if i in rows]
        refs = sorted({rows[i]["ref"] for i in range(a, b + 1) if i in rows})
        print(f"  {seg_of(a):9s} {a:3d}–{b:3d}: média {100 * np.mean(r):3.0f}%  mín {100 * min(r):3.0f}%  máx {100 * max(r):3.0f}%  · fino {100 * np.mean(fine):3.0f}%  ({', '.join(refs)})")
    out = arg("json", "")
    if out:
        json.dump({"dir": d, "stills": {names[f]: round(v[0], 2) for f, v in stills.items()}, "frames": rows}, open(out, "w"), indent=0)
        print(out)


if __name__ == "__main__":
    main()
