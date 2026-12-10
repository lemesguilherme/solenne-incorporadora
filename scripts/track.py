# Rastreio dos overlays que precisam seguir a imagem (gravado em src/generated.json, chave "track").
#   tower:  quadros 154 (keyframe 02) → 184 (fim da aproximação do drone). A faixa do pavimento
#           desenhada no kf02 acompanha a torre enquanto o drone se aproxima.
#   living: quadros 279 → 318 (a sala quase parada, keyframe 03). Os hotspots são marcados no kf03 e
#           seguem a deriva lenta da câmera.
# Cada entrada é uma afim 2×3 em unidades lógicas (1280 × 720) que leva um ponto do quadro-âncora
# para o quadro i. Encadeada quadro a quadro (ECC afim, na região do assunto) e com uma suavização
# leve, para o overlay não tremer com o ruído do vídeo.
# Uso: python -X utf8 scripts/track.py   (depois de build_frames.py)
import json

import cv2
import numpy as np

GEN = "src/generated.json"
LW, LH = 1280, 720
SC = 640 / LW  # rastreio em 640 px


def gray(i):
    im = cv2.imread(f"public/frames/{i:04d}.webp", cv2.IMREAD_GRAYSCALE)
    im = cv2.resize(im, (640, 360), interpolation=cv2.INTER_AREA)
    return cv2.GaussianBlur(im, (0, 0), 1.0).astype(np.float32) / 255


def ecc(a, b, mask, init=None):
    """afim que leva coordenadas de `a` para `b` (em px de 640)."""
    warp = np.eye(2, 3, dtype=np.float32) if init is None else init.astype(np.float32)
    crit = (cv2.TERM_CRITERIA_EPS | cv2.TERM_CRITERIA_COUNT, 200, 1e-6)
    # findTransformECC acha W tal que b(W·x) ≈ a(x): W leva a → b
    cc, warp = cv2.findTransformECC(a, b, warp, cv2.MOTION_AFFINE, crit, mask, 5)
    return cc, warp


def to3(m):
    return np.vstack([m, [0, 0, 1]])


def chain(frames, roi, anchor_first=True):
    """afins (lógicas) do primeiro quadro da lista até cada um, encadeadas."""
    x0, y0, x1, y1 = [int(v * SC) for v in roi]
    out = {frames[0]: np.eye(3)}
    prev = gray(frames[0])
    acc = np.eye(3)
    worst = 1.0
    for i in frames[1:]:
        cur = gray(i)
        mask = np.zeros_like(prev, np.uint8)
        # a região acompanha o assunto: é a ROI do quadro-âncora levada pela afim acumulada
        pts = (acc @ np.array([[x0, x1, x1, x0], [y0, y0, y1, y1], [1, 1, 1, 1]], float))[:2].T
        cv2.fillConvexPoly(mask, np.round(pts).astype(np.int32), 255)
        cc, w = ecc(prev, cur, mask)
        worst = min(worst, cc)
        acc = to3(w) @ acc
        out[i] = acc.copy()
        prev = cur
    # px de 640 → lógicas
    S = np.diag([SC, SC, 1])
    return {i: np.linalg.inv(S) @ m @ S for i, m in out.items()}, worst


def smooth(mats, frames, k=1):
    keys = list(frames)
    arr = np.array([mats[i][:2].ravel() for i in keys])
    sm = arr.copy()
    for j in range(len(keys)):
        a, b = max(0, j - k), min(len(keys), j + k + 1)
        sm[j] = arr[a:b].mean(0)
    sm[0] = arr[0]
    return {i: sm[j].reshape(2, 3) for j, i in enumerate(keys)}


def main():
    gen = json.load(open(GEN, encoding="utf8"))
    track = {}
    # torre: do kf02 (154) ao fim da aproximação (184); ROI = a torre inteira no kf02
    fr = list(range(154, 185))
    mats, worst = chain(fr, (570, 40, 915, 720))
    mats = smooth(mats, fr)
    track["tower"] = {"from": fr[0], "m": [np.round(mats[i], 5).ravel().tolist() for i in fr]}
    print(f"torre: {len(fr)} quadros, pior correlação {worst:.3f}")
    # sala: do kf03 (318) para trás até 279 (a câmera quase parada); ROI = o quadro todo menos bordas
    fr = list(range(318, 278, -1))
    mats, worst = chain(fr, (40, 30, 1240, 690))
    mats = smooth(mats, fr)
    fr.reverse()
    track["living"] = {"from": fr[0], "m": [np.round(mats[i], 5).ravel().tolist() for i in fr]}
    print(f"sala: {len(fr)} quadros, pior correlação {worst:.3f}")
    gen["track"] = track
    json.dump(gen, open(GEN, "w", encoding="utf8"), ensure_ascii=False, indent=1)
    print("src/generated.json: track")


if __name__ == "__main__":
    main()
