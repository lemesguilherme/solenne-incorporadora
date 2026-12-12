# Conferência da extensão das imagens de repouso (scripts/extend_stills.py): antes × depois.
# Para cada keyframe:
#   out/extensao/prancha_<kf>.jpg  recortes em 100% (pixels da série de 2560, sem redimensionar) de alguns
#                                  quadros do alcance: antes | depois, mais a imagem de repouso no mesmo
#                                  recorte, levada ao quadro, como referência
#   out/extensao/<kf>.mp4          o trecho inteiro, recorte em 100%, antes | depois, em 12 qps (metade da
#                                  velocidade), ida e volta: é onde se vê se algum detalhe "nada"
#   out/extensao/fatia_<kf>.png    fatia no tempo: uma linha do recorte em cada quadro, empilhada (antes
#                                  em cima, depois embaixo). Bordas lisas = nada treme.
# As âncoras em alta definição do plano (extend_stills.py --ancoras) saem do mesmo jeito, com o nome delas.
# --faixa=16-52 faz, além disso, uma prancha, um vídeo e uma fatia de um trecho inteiro, que pode
# atravessar várias fontes: é onde se confere a fusão entre duas vizinhas (o rótulo de cada quadro traz o
# peso de cada fonte). --quadros escolhe os quadros da prancha; --foco, o centro do recorte.
# "Antes" vem de --antes (padrão: o que está no HEAD do git); "depois", de --depois (padrão: public).
# Uso: python -X utf8 scripts/prancha_extensao.py [--antes=git|pasta] [--depois=public] [--only=kf02]
#        [--plano=pasta/extend.json] [--faixa=16-52 --quadros=20,24,30,35,41,48 --foco=0.56,0.52]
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
FOCUS_SEG = {"studio": (0.56, 0.52)}  # âncoras: pelo trecho
S = lambda s: np.array([[s, 0, (s - 1) / 2], [0, s, (s - 1) / 2], [0, 0, 1]])  # 1920 → grade s×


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


def film(before, after, span, box, name, weights):
    """Vídeo (12 qps, ida e volta) e fatia no tempo de um trecho, antes | depois, no recorte."""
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
        cv2.imwrite(os.path.join(tmp, f"{i:04d}.png"), np.hstack([label(b, f"{name} · {g} · antes"), label(a, f"depois · {weights(g)}")]))
    subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-framerate", "12", "-i", os.path.join(tmp, "%04d.png"), "-c:v", "libx264", "-crf", "12",
                    "-pix_fmt", "yuv420p", os.path.join(OUT, f"{name}.mp4")], check=True)
    for f in os.listdir(tmp):
        os.remove(os.path.join(tmp, f))
    os.rmdir(tmp)
    # fatia no tempo: a linha do meio do recorte, 6 px de altura por quadro
    line = CH // 2
    sl = lambda idx: np.vstack([np.repeat(p[idx][line:line + 1], 6, axis=0) for p in pairs])
    cv2.imwrite(os.path.join(OUT, f"fatia_{name}.png"), np.vstack([label(sl(1), f"{name} {span[0]}-{span[-1]} · antes (um quadro a cada 6 px)")[:30], sl(1), label(sl(2), "depois")[:30], sl(2)]))


def main():
    before, after = arg("antes", "git"), arg("depois", "public")
    only = set(arg("only", "").split(",")) - {""}
    saved = json.load(open(arg("plano", ""), encoding="utf-8")) if arg("plano", "") else PLAN or {"plan": {}}
    parts = {int(g): ps for g, ps in saved["plan"].items()}
    # a fonte de maior peso de cada quadro
    plan = {g: max(ps, key=lambda p: p["w"]) for g, ps in parts.items()}
    weights = lambda g: " + ".join(f"{p['src'].split('_')[0]} {p['w']:.2f}" for p in parts.get(g, [])) or "sem fonte"
    seg_of = lambda g: next(s["name"] for s in GEN["frames"]["segments"] if s["from"] <= g <= s["to"])
    os.makedirs(OUT, exist_ok=True)
    k = 2560 / 1920
    # fontes: as imagens de repouso dos keyframes e as âncoras do plano (imagem e homografia para o quadro dela)
    sources = [{"name": st["name"], "frame": st["frame"], "file": "public" + st["file"], "a": np.eye(3), "focus": FOCUS.get(st["name"])} for st in GEN["stills"] if not st.get("rest")]
    for name, a in saved.get("sources", {}).items():
        g = int(name[1:5])
        sources.append({"name": name, "frame": g, "file": a["file"], "a": np.array(a["a"]).reshape(3, 3), "focus": FOCUS_SEG.get(seg_of(g), (0.5, 0.5))})
    for st in sources:
        name = st["name"]
        gs = sorted(g for g, p in plan.items() if p["src"] == name)
        if not gs or (only and name not in only):
            continue
        fx, fy = st["focus"]
        x0, y0 = int(fx * 2560 - CW / 2), int(fy * 1440 - CH / 2)
        box = (slice(y0, y0 + CH), slice(x0, x0 + CW))
        still = cv2.imread(st["file"])
        ks = still.shape[1] / 1920

        def ref(g):  # a imagem da fonte levada ao quadro g, no mesmo recorte
            M = S(k) @ np.array(plan[g]["h"]).reshape(3, 3) @ st["a"] @ np.linalg.inv(S(ks))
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
            rows.append(np.hstack([label(b, f"{name} · quadro {g} · antes"), label(a, f"depois ({weights(g)}; erro {plan[g]['e']:.2f} px)"), label(ref(g), "imagem da fonte levada ao quadro")]))
        cv2.imwrite(os.path.join(OUT, f"prancha_{name}.jpg"), np.vstack(rows), [cv2.IMWRITE_JPEG_QUALITY, 93])
        # vídeo e fatia no tempo: o alcance inteiro mais 4 quadros de cada lado (dentro do mesmo plano)
        lo, hi = max(1, gs[0] - 4), min(GEN["frames"]["count"], gs[-1] + 4)
        film(before, after, list(range(lo, hi + 1)), box, name, weights)
        print(f"{name}: prancha com os quadros {picks}, vídeo e fatia de {lo} a {hi}")
    if arg("faixa", ""):
        lo, hi = (int(x) for x in arg("faixa", "").split("-"))
        fx, fy = (float(x) for x in arg("foco", "0.56,0.52").split(","))
        x0, y0 = int(fx * 2560 - CW / 2), int(fy * 1440 - CH / 2)
        box = (slice(y0, y0 + CH), slice(x0, x0 + CW))
        name = f"faixa_{lo}-{hi}"
        picks = [int(x) for x in arg("quadros", "").split(",") if x] or list(range(lo, hi + 1, max(1, (hi - lo) // 7)))
        rows = [np.hstack([label(load(before, g)[box], f"quadro {g} · antes"), label(load(after, g)[box], f"depois · {weights(g)}")]) for g in picks]
        cv2.imwrite(os.path.join(OUT, f"prancha_{name}.jpg"), np.vstack(rows), [cv2.IMWRITE_JPEG_QUALITY, 93])
        film(before, after, list(range(lo, hi + 1)), box, name, weights)
        print(f"{name}: prancha com os quadros {picks}, vídeo e fatia")


if __name__ == "__main__":
    main()
