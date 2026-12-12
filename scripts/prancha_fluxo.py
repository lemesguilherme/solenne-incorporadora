# Detalhe levado por fluxo óptico (scripts/fluxo.py), antes × depois, em cada trecho: pranchas em 100% de
# zoom (três recortes em três quadros), vídeo lado a lado em meia velocidade (ida e volta), fatia no tempo
# (uma linha de cada quadro, empilhadas: textura que "nada" aparece como risco torto) e o tremor do
# detalhe fino (o que sobra dele depois de levar o quadro anterior a este pelo movimento da câmera).
# Compara a série frames-l (2560) de duas pastas.
# Uso: python -X utf8 scripts/prancha_fluxo.py --antes=out/fluxo_antes --depois=public [--out=out/fluxo_pranchas]
import json
import os
import subprocess
import sys

import cv2
import numpy as np

arg = lambda name, default: next((a.split("=", 1)[1] for a in sys.argv if a.startswith(f"--{name}=")), default)
BEFORE, AFTER, OUT = arg("antes", "out/fluxo_antes"), arg("depois", "public"), arg("out", "out/fluxo_pranchas")
CW, CH = 480, 360
CROPS = {  # (x, y) na série de 2560
    "torre": {"folhagem": (1230, 560), "cidade": (300, 760), "ripado": (1420, 290)},
    "aproximacao": {"fachada": (1040, 420), "cidade": (200, 760), "varandas": (1500, 700)},
    "sala": {"centro": (1040, 540), "esquerda": (300, 400), "direita": (1700, 700)},
    "rooftop": {"folhagem": (1800, 520), "cidade": (1000, 590), "deck": (300, 780)},
}
NAMES = ["torre", "aproximacao", "sala", "rooftop"]


def label(im, text):
    im = im.copy()
    cv2.rectangle(im, (0, 0), (im.shape[1], 24), (0, 0, 0), -1)
    cv2.putText(im, text, (6, 17), cv2.FONT_HERSHEY_SIMPLEX, 0.5, (255, 255, 255), 1, cv2.LINE_AA)
    return im


dis = cv2.DISOpticalFlow_create(cv2.DISOPTICAL_FLOW_PRESET_MEDIUM)


def jitter(seq, box):
    out, prev = [], None
    for im in seq:
        g = cv2.cvtColor(im, cv2.COLOR_BGR2GRAY).astype(np.float32)
        hp = g - cv2.GaussianBlur(g, (0, 0), 3)
        if prev is not None:
            fl = dis.calc(cv2.GaussianBlur(g, (0, 0), 2).astype(np.uint8), cv2.GaussianBlur(prev[0], (0, 0), 2).astype(np.uint8), None)
            yy, xx = np.mgrid[0:g.shape[0], 0:g.shape[1]].astype(np.float32)
            w = cv2.remap(prev[1], xx + fl[..., 0], yy + fl[..., 1], cv2.INTER_CUBIC)
            out.append(float((hp - w)[box].std() / max(1e-6, (hp[box].std() + w[box].std()) / 2)))
        prev = (g, hp)
    return out


def main():
    os.makedirs(OUT, exist_ok=True)
    ranges = json.load(open("src/generated.json", encoding="utf-8"))["flow"]["ranges"] if "--faixas" not in " ".join(sys.argv) else None
    ranges = ranges or [[int(x) for x in r.split("-")] for r in arg("faixas", "").split(",")]
    for name, (lo, hi) in zip(NAMES, ranges):
        gs = list(range(lo, hi + 1))
        seqs = {k: [cv2.imread(os.path.join(d, "frames-l", f"{g:04d}.webp")) for g in gs] for k, d in (("antes", BEFORE), ("depois", AFTER))}
        picks = [0, len(gs) // 4, len(gs) // 2, 3 * len(gs) // 4, len(gs) - 1]
        for cname, (x, y) in CROPS[name].items():
            box = (slice(y, y + CH), slice(x, x + CW))
            rows = [np.hstack([label(seqs[k][i][box], f"{k} · {gs[i]}") for i in picks]) for k in ("antes", "depois")]
            cv2.imwrite(os.path.join(OUT, f"prancha_{name}_{cname}.png"), np.vstack(rows))
            sl = [np.vstack([label(np.zeros((24, CW, 3), np.uint8), k)] + [np.repeat(seqs[k][i][y + CH // 2:y + CH // 2 + 1, x:x + CW], 4, axis=0) for i in range(len(gs))]) for k in ("antes", "depois")]
            cv2.imwrite(os.path.join(OUT, f"fatia_{name}_{cname}.png"), np.hstack(sl))
        tmp = os.path.join(OUT, "_vid")
        os.makedirs(tmp, exist_ok=True)
        order = list(range(len(gs))) + list(range(len(gs) - 2, 0, -1))
        for n, i in enumerate(order):
            rows = [np.hstack([label(seqs[k][i][y:y + CH, x:x + CW], f"{k} · {cname} · {gs[i]}") for k in ("antes", "depois")]) for cname, (x, y) in CROPS[name].items()]
            cv2.imwrite(os.path.join(tmp, f"{n:04d}.png"), np.vstack(rows))
        subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-framerate", "12", "-i", os.path.join(tmp, "%04d.png"), "-c:v", "libx264", "-crf", "12", "-pix_fmt", "yuv420p", os.path.join(OUT, f"video_{name}.mp4")], check=True)
        for f in os.listdir(tmp):
            os.remove(os.path.join(tmp, f))
        os.rmdir(tmp)
        print(f"{name} {lo}–{hi}: tremor médio (máximo) antes → depois")
        for bname, box in ({"miolo": (slice(360, 1080), slice(640, 1920))} | {c: (slice(y, y + CH), slice(x, x + CW)) for c, (x, y) in CROPS[name].items()}).items():
            a, b = jitter(seqs["antes"], box), jitter(seqs["depois"], box)
            step = max(abs(b[i + 1] - b[i]) for i in range(len(b) - 1))
            print(f"  {bname:9s} {np.mean(a):.3f} ({max(a):.3f}) → {np.mean(b):.3f} ({max(b):.3f}) · maior salto entre quadros {step:.3f} (quadro {gs[1 + int(np.argmax([abs(b[i + 1] - b[i]) for i in range(len(b) - 1)]))]})")


if __name__ == "__main__":
    main()
