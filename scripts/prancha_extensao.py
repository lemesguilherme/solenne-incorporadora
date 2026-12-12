# Conferência da extensão das imagens de repouso (scripts/extend_stills.py): antes × depois.
# Para cada keyframe:
#   out/extensao/prancha_<kf>.jpg  recortes em 100% (pixels da série de 2560, sem redimensionar) de alguns
#                                  quadros do alcance: antes | depois, mais a imagem de repouso no mesmo
#                                  recorte, levada ao quadro, como referência
#   out/extensao/<kf>.mp4          o trecho inteiro, recorte em 100%, antes | depois, em 12 qps (metade da
#                                  velocidade), ida e volta: é onde se vê se algum detalhe "nada"
#   out/extensao/fatia_<kf>.png    fatia no tempo: uma linha do recorte em cada quadro, empilhada (antes
#                                  em cima, depois embaixo). Bordas lisas = nada treme.
# "Antes" vem de --antes (padrão: o que está no HEAD do git); "depois", de --depois (padrão: public).
# Uso: python -X utf8 scripts/prancha_extensao.py [--antes=git|pasta] [--depois=public] [--only=kf02]
import json
import os
import subprocess
import sys

import cv2
import numpy as np

GEN = json.load(open("src/generated.json", encoding="utf-8"))
PLAN = json.load(open("scripts/.cache/extend.json", encoding="utf-8")) if os.path.exists("scripts/.cache/extend.json") else None
OUT = "out/extensao"
CW, CH = 800, 600  # recorte em 100%
# centro do recorte de cada keyframe (fração do quadro): onde há detalhe fino para julgar
FOCUS = {"kf01": (0.56, 0.52), "kf01b": (0.56, 0.50), "kf02": (0.50, 0.42), "kf03": (0.42, 0.60), "kf04": (0.50, 0.62)}


def arg(name, default):
    return next((a.split("=", 1)[1] for a in sys.argv if a.startswith(f"--{name}=")), default)


def load(where, g):
    rel = f"public/frames-l/{g:04d}.webp"
    if where == "git":
        data = subprocess.run(["git", "show", f"HEAD:{rel}"], capture_output=True, check=True).stdout
        return cv2.imdecode(np.frombuffer(data, np.uint8), cv2.IMREAD_COLOR)
    return cv2.imread(os.path.join(where, "frames-l", f"{g:04d}.webp"))


def label(im, text):
    im = im.copy()
    cv2.rectangle(im, (0, 0), (im.shape[1], 30), (0, 0, 0), -1)
    cv2.putText(im, text, (8, 21), cv2.FONT_HERSHEY_SIMPLEX, 0.6, (255, 255, 255), 1, cv2.LINE_AA)
    return im


def main():
    before, after = arg("antes", "git"), arg("depois", "public")
    only = set(arg("only", "").split(",")) - {""}
    saved = json.load(open(arg("plano", ""), encoding="utf-8")) if arg("plano", "") else PLAN or {"plan": {}}
    # a fonte de maior peso de cada quadro
    plan = {int(g): max(parts, key=lambda p: p["w"]) for g, parts in saved["plan"].items()}
    os.makedirs(OUT, exist_ok=True)
    for st in GEN["stills"]:
        name = st["name"]
        gs = sorted(g for g, p in plan.items() if p["src"] == name)
        if not gs or (only and name not in only):
            continue
        fx, fy = FOCUS[name]
        x0, y0 = int(fx * 2560 - CW / 2), int(fy * 1440 - CH / 2)
        box = (slice(y0, y0 + CH), slice(x0, x0 + CW))
        still = cv2.imread("public" + st["file"])
        k = 2560 / 1920
        S = lambda s: np.array([[s, 0, (s - 1) / 2], [0, s, (s - 1) / 2], [0, 0, 1]])
        ks = still.shape[1] / 1920

        def ref(g):  # a imagem de repouso levada ao quadro g, no mesmo recorte
            M = S(k) @ np.array(plan[g]["h"]).reshape(3, 3) @ np.linalg.inv(S(ks))
            return cv2.warpPerspective(still, M, (2560, 1440), flags=cv2.INTER_AREA)[box]

        # prancha: o quadro mais longe, o meio da rampa, o primeiro com peso 1 e o vizinho do repouso
        full = [g for g in gs if plan[g]["w"] >= 0.999 and g != st["frame"]]
        ramp = [g for g in gs if 0.3 < plan[g]["w"] < 0.7]
        side = lambda xs, far: (max if far else min)(xs, key=lambda g: abs(g - st["frame"]))
        picks = []
        for d in (-1, 1):
            f = [g for g in full if (g - st["frame"]) * d > 0]
            r = [g for g in ramp if (g - st["frame"]) * d > 0]
            a = [g for g in gs if (g - st["frame"]) * d > 0]
            if a:
                picks += [side(a, True)] + ([side(r, False)] if r else []) + ([side(f, True), side(f, False)] if f else [])
        picks = sorted(set(picks))
        rows = []
        for g in picks:
            b, a = load(before, g)[box], load(after, g)[box]
            rows.append(np.hstack([label(b, f"{name} · quadro {g} · antes"), label(a, f"depois (peso {plan[g]['w']:.2f}, erro {plan[g]['e']:.2f} px)"), label(ref(g), "imagem de repouso levada ao quadro")]))
        cv2.imwrite(os.path.join(OUT, f"prancha_{name}.jpg"), np.vstack(rows), [cv2.IMWRITE_JPEG_QUALITY, 93])
        # vídeo e fatia no tempo: o alcance inteiro mais 4 quadros de cada lado (dentro do mesmo plano)
        seg = next(s for s in GEN["frames"]["segments"] if s["from"] <= st["frame"] <= s["to"])
        lo, hi = max(1, gs[0] - 4), min(GEN["frames"]["count"], gs[-1] + 4)
        span = [g for g in range(lo, hi + 1)]
        pairs = []
        for g in span:
            b, a = load(before, g), load(after, g)
            if b is None:
                continue
            a = b if a is None else a  # fora do plano o quadro não mudou (pasta de teste só tem os trocados)
            pairs.append((g, b[box], a[box]))
        tmp = os.path.join(OUT, f"_{name}")
        os.makedirs(tmp, exist_ok=True)
        order = list(range(len(pairs))) + list(range(len(pairs) - 2, 0, -1))
        for i, j in enumerate(order):
            g, b, a = pairs[j]
            w = plan.get(g, {"w": 0})["w"]
            cv2.imwrite(os.path.join(tmp, f"{i:04d}.png"), np.hstack([label(b, f"{name} · {g} · antes"), label(a, f"depois · peso {w:.2f}")]))
        subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-framerate", "12", "-i", os.path.join(tmp, "%04d.png"), "-c:v", "libx264", "-crf", "12",
                        "-pix_fmt", "yuv420p", os.path.join(OUT, f"{name}.mp4")], check=True)
        for f in os.listdir(tmp):
            os.remove(os.path.join(tmp, f))
        os.rmdir(tmp)
        # fatia no tempo: a linha do meio do recorte, 6 px de altura por quadro
        line = CH // 2
        sl = lambda idx: np.vstack([np.repeat(p[idx][line:line + 1], 6, axis=0) for p in pairs])
        cv2.imwrite(os.path.join(OUT, f"fatia_{name}.png"), np.vstack([label(sl(1), f"{name} {span[0]}-{span[-1]} · antes (um quadro a cada 6 px)")[:30], sl(1), label(sl(2), "depois")[:30], sl(2)]))
        print(f"{name}: prancha com os quadros {picks}, vídeo e fatia de {span[0]} a {span[-1]}")


if __name__ == "__main__":
    main()
