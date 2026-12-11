# Faixas dos pavimentos na fachada (keyframe 02, o repouso do capítulo "Pavimentos").
# Mede no repouso de 2720 px a borda de cada laje (linhas claras horizontais na coluna da torre) e grava
# src/floors.json: as faixas em unidades lógicas do quadro (1280 × 720, as que src/film.ts projeta na tela
# com o cover e a câmera atuais) e, para conferência, em px de cada série publicada (frames, frames-l,
# frames-m, frames-mp, stills e as vistas noturnas alinhadas), com o recorte horizontal das séries em pé.
# Só entram os pavimentos inteiros no quadro (do 9º ao 24º); os de baixo ficam "abaixo do quadro".
# Uso: python -X utf8 scripts/calibrate_floors.py [--debug]   (--debug grava out/floors_debug.jpg)
import json
import os
import sys

import cv2
import numpy as np

GEN = json.load(open("src/generated.json", encoding="utf-8"))
KF = next(s for s in GEN["stills"] if s["name"] == "kf02")
LW, LH = 1280, 720
TOWER = (577, 908)  # bordas das lajes, em x lógico
ROOF, TOP22, PITCH = 46, 173, 36.5  # estimativa inicial: topo da cobertura, laje do 23º e passo dos andares


def main():
    img = cv2.imread("public" + KF["file"])
    k = img.shape[1] / LW
    g = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY).astype(np.float32)
    # as lajes são faixas claras: realce de linhas horizontais claras na coluna central da torre
    x0, x1 = int((TOWER[0] + 60) * k), int((TOWER[1] - 60) * k)
    prof = cv2.GaussianBlur(g[:, x0:x1].mean(1).reshape(-1, 1), (0, 0), 1.5 * k / 2).ravel()
    prof = prof - cv2.GaussianBlur(prof.reshape(-1, 1), (0, 0), 14 * k / 2).ravel()

    # As lajes são periódicas, com o passo variando devagar com a perspectiva: ajusta y(i) = a + b·i + c·i²
    # (i = 0 na laje do 23º) maximizando o brilho somado nas 16 linhas previstas. Um pico isolado (uma
    # jardineira, uma luz) não puxa a medida, porque todas as lajes entram juntas.
    samp = lambda y: float(np.interp(y * k, np.arange(len(prof)), prof))
    best = (-1e9, TOP22, PITCH, 0.0)
    for a in np.arange(TOP22 - 10, TOP22 + 10, 0.25):
        for b in np.arange(PITCH - 2.5, PITCH + 2.5, 0.05):
            for c in np.arange(-0.12, 0.121, 0.02):
                ys = [a + b * i + c * i * i for i in range(16)]
                if ys[-1] > LH + b:
                    continue
                sc = sum(samp(y) for y in ys if y < LH - 1)
                if sc > best[0]:
                    best = (sc, a, b, c)
    _, a, b, c = best
    edges = {22 - i: round(a + b * i + c * i * i, 2) for i in range(15)}  # n → topo do pavimento n
    pitch = b + c * 14
    print(f"lajes: y = {a:.2f} + {b:.2f}·i + {c:.3f}·i²")
    floors = []
    for n in range(8, 23):
        y0 = edges[n]
        y1 = edges[n - 1] if n - 1 in edges else min(LH, round(y0 + pitch, 2))
        if y1 - y0 > 0.6 * pitch:  # só os pavimentos inteiros no quadro
            floors.append({"n": n, "y0": y0, "y1": y1})
    mid = round((ROOF + edges[22]) / 2, 2)  # duplex: o 23º embaixo, o 24º em cima
    floors += [{"n": 23, "y0": mid, "y1": edges[22]}, {"n": 24, "y0": float(ROOF), "y1": mid}]
    px = KF["portrait"]["x"]
    series = {
        "frames": {"w": 1920, "h": 1080, "x": 0, "lw": LW},
        "frames-l": {"w": 2560, "h": 1440, "x": 0, "lw": LW},
        "frames-m": {"w": 1280, "h": 720, "x": 0, "lw": LW},
        "frames-mp": {"w": 1080, "h": 1620, "x": GEN["portrait"]["x"][KF["frame"] - 1], "lw": GEN["portrait"]["w"]},
        "stills": {"w": KF["w"], "h": KF["h"], "x": 0, "lw": LW},
        "stills-l": {"w": KF["l"]["w"], "h": KF["l"]["h"], "x": 0, "lw": LW},
        "stills-p": {"w": round(KF["portrait"]["w"] / LW * KF["l"]["w"]), "h": KF["l"]["h"], "x": px, "lw": KF["portrait"]["w"]},
    }
    for s in series.values():  # px da série por unidade lógica, e as faixas em px dela
        s["k"] = round(s["w"] / s["lw"], 5)
        s["bands"] = [[round(f["y0"] * s["k"], 1), round(f["y1"] * s["k"], 1)] for f in floors]
        s["tower"] = [round((TOWER[0] - s["x"]) * s["k"], 1), round((TOWER[1] - s["x"]) * s["k"], 1)]
    out = {"ref": [LW, LH], "frame": KF["frame"], "tower": list(TOWER), "pitch": round(pitch, 2), "below": list(range(1, floors[0]["n"])), "floors": floors, "series": series}
    json.dump(out, open("src/floors.json", "w", encoding="utf-8"), indent=1)
    print(f"{len(floors)} pavimentos medidos ({floors[0]['n']}º ao 24º), passo {pitch:.2f} px lógicos; do {floors[0]['n'] - 1}º para baixo, abaixo do quadro")
    if "--debug" in sys.argv:
        os.makedirs("out", exist_ok=True)
        dbg = img.copy()
        for f in floors:
            for y in (f["y0"], f["y1"]):
                cv2.line(dbg, (int(TOWER[0] * k), int(y * k)), (int(TOWER[1] * k), int(y * k)), (0, 200, 255), 2)
            cv2.putText(dbg, str(f["n"]), (int(TOWER[1] * k) + 10, int((f["y0"] + f["y1"]) / 2 * k) + 8), 0, 1.0, (0, 200, 255), 2)
        cv2.imwrite("out/floors_debug.jpg", cv2.resize(dbg, (1360, 765)), [cv2.IMWRITE_JPEG_QUALITY, 85])


if __name__ == "__main__":
    main()
