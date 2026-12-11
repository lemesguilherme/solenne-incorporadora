# Faixas dos pavimentos na fachada de "Escolha seu andar" (public/vistas/torre.*, a torre inteira).
# Mede as lajes na própria imagem e grava src/floors.json: a faixa de cada pavimento em px do quadro
# lógico (1280 × 720) e em px de cada série publicada (base, -l, -m e o recorte em pé, -p).
#
# Contagem (conferida na prancha de --debug): acima do térreo de acesso a torre tem 20 pavimentos.
#   1º        o andar do jardim, sobre o embasamento
#   2º a 18º  17 andares tipo, entre 18 lajes de passo regular
#   19º e 20º a cobertura: o volume de vidro, em dois níveis (o de baixo abre para o terraço da piscina)
# As 18 lajes dos andares tipo são periódicas: ajusta-se y(i) = a + b·i + c·i² a todas juntas, maximizando
# o brilho somado nas linhas previstas, de modo que uma jardineira ou uma luz isolada não puxa a medida.
# As três linhas fora da série (topo e meio do volume de vidro, laje do jardim) são o pico mais próximo.
# Uso: python -X utf8 scripts/calibrate_floors.py [--debug]   (--debug grava out/floors_debug.jpg)
import json
import sys

import cv2
import numpy as np

SRC = "public/vistas/torre.webp"
AMB = json.load(open("src/ambientes.json", encoding="utf-8"))
LW, LH = 1280, 720
TOWER = (515, 767)  # bordas das lajes, em x lógico
FLOORS = 20
SLAB18, PITCH = 153.0, 26.6  # palpite: topo do 18º (a laje sob o terraço) e passo entre lajes, em y lógico
EXTRA = {"top": 81.0, "mid": 120.5, "garden": 638.0}  # palpites das linhas fora da série


def main():
    img = cv2.imread(SRC)
    k = img.shape[1] / LW
    g = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY).astype(np.float32)
    x0, x1 = int((TOWER[0] + 16) * k), int((TOWER[1] - 16) * k)
    prof = cv2.GaussianBlur(g[:, x0:x1].mean(1).reshape(-1, 1), (0, 0), 1.0 * k).ravel()
    prof = prof - cv2.GaussianBlur(prof.reshape(-1, 1), (0, 0), 10 * k).ravel()
    samp = lambda y: float(np.interp(y * k, np.arange(len(prof)), prof))

    best = (-1e9, SLAB18, PITCH, 0.0)
    for a in np.arange(SLAB18 - 6, SLAB18 + 6, 0.2):
        for b in np.arange(PITCH - 1.2, PITCH + 1.2, 0.02):
            for c in np.arange(-0.03, 0.031, 0.01):
                sc = sum(samp(a + b * i + c * i * i) for i in range(18))
                if sc > best[0]:
                    best = (sc, a, b, c)
    _, a, b, c = best
    slab = [a + b * i + c * i * i for i in range(18)]  # slab[i]: topo do pavimento 18 − i
    print(f"lajes dos andares tipo: y = {a:.2f} + {b:.2f}·i + {c:+.3f}·i²")

    def peak(y):
        ys = np.arange(y - 5, y + 5, 0.1)
        return float(ys[int(np.argmax([samp(v) for v in ys]))])

    top, mid, garden = (peak(EXTRA[n]) for n in ("top", "mid", "garden"))
    edges = [top, mid] + slab + [garden]  # 21 linhas → 20 pavimentos, de cima para baixo
    floors = [{"n": FLOORS - i, "y0": round(edges[i], 2), "y1": round(edges[i + 1], 2)} for i in range(FLOORS)][::-1]
    assert all(f["y1"] - f["y0"] > 0.7 * b for f in floors), "faixa estreita demais: confira a prancha de --debug"

    # px de cada série publicada: as inteiras só mudam de escala; a em pé é um recorte (x deslocado)
    tw = AMB["tower"]
    wl = tw["day"]["w"]
    tall = tw["tall"]
    kp = wl["l"] / LW
    series = {
        "torre": {"w": wl["d"], "k": wl["d"] / LW, "x": 0},
        "torre-l": {"w": wl["l"], "k": wl["l"] / LW, "x": 0},
        "torre-m": {"w": wl["m"], "k": wl["m"] / LW, "x": 0},
        "torre-p": {"w": round(tall["w"] * kp), "k": kp, "x": round(tall["x"] * kp)},
    }
    for s in series.values():
        s["k"] = round(s["k"], 5)
        s["tower"] = [round(TOWER[0] * s["k"] - s["x"]), round(TOWER[1] * s["k"] - s["x"])]
        s["floors"] = [[f["n"], round(f["y0"] * s["k"]), round(f["y1"] * s["k"])] for f in floors]
    out = {"ref": [LW, LH], "count": FLOORS, "tower": list(TOWER), "tall": tall, "floors": floors, "series": series}
    json.dump(out, open("src/floors.json", "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    hs = [f["y1"] - f["y0"] for f in floors]
    print(f"{FLOORS} pavimentos; altura das faixas de {min(hs):.1f} a {max(hs):.1f} px lógicos (tipo: {b:.2f})")

    if "--debug" in sys.argv:
        c0, c1 = int(TOWER[0] * k) - 260, int(TOWER[1] * k) + 260
        dbg = img[:, c0:c1].copy()
        for f in floors:
            y0, y1 = int(f["y0"] * k), int(f["y1"] * k)
            cv2.line(dbg, (int(TOWER[0] * k) - c0, y0), (int(TOWER[1] * k) - c0, y0), (0, 220, 255), 2)
            cv2.putText(dbg, str(f["n"]), (int(TOWER[1] * k) - c0 + 14, (y0 + y1) // 2 + 9), cv2.FONT_HERSHEY_SIMPLEX, 0.9, (0, 0, 255), 2)
        y1 = int(floors[0]["y1"] * k)
        cv2.line(dbg, (int(TOWER[0] * k) - c0, y1), (int(TOWER[1] * k) - c0, y1), (0, 220, 255), 2)
        cv2.imwrite("out/floors_debug.jpg", dbg, [cv2.IMWRITE_JPEG_QUALITY, 88])


if __name__ == "__main__":
    main()
