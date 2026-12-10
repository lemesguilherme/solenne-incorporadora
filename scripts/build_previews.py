# Atlas de prévias (public/frames-p/atlas.webp): o começo, o fim e 1 a cada 8 quadros de CADA trecho
# do filme, numa imagem só. O preloader libera o site com os primeiros quadros + este atlas; os
# quadros completos chegam depois, por proximidade do scroll. Se alguém rolar rápido para um trecho
# que ainda não chegou, vê a prévia suave por um instante, nunca um quadro vazio, e nunca a prévia de
# um quadro do outro lado de um corte. Uma imagem só porque, numa conexão real, o custo é a latência
# de cada requisição, não os bytes. Derivado de public/frames-m/; roda no fim de `npm run assets`.
import json
import math
import os

from PIL import Image

SRC = "public/frames-m"
OUT = "public/frames-p"
GEN = "src/generated.json"
STRIDE = 8
W, H = 400, 225
COLS = 8

gen = json.load(open(GEN))
idx = []
for s in gen["frames"]["segments"]:
    ks = list(range(s["from"], s["to"] + 1, STRIDE))
    if ks[-1] != s["to"]:
        ks.append(s["to"])
    idx += ks
# o celular só tem os quadros ímpares; as prévias valem para os dois (vêm do desktop)
os.makedirs(OUT, exist_ok=True)
rows = math.ceil(len(idx) / COLS)
atlas = Image.new("RGB", (COLS * W, rows * H), (0xD9, 0xD5, 0xCD))
for k, i in enumerate(idx):
    im = Image.open(os.path.join(SRC, f"{i:04d}.webp")).convert("RGB").resize((W, H), Image.LANCZOS)
    atlas.paste(im, ((k % COLS) * W, (k // COLS) * H))
path = os.path.join(OUT, "atlas.webp")
atlas.save(path, quality=55, method=6)

gen["previews"] = {"idx": idx, "w": W, "h": H, "cols": COLS, "file": "/frames-p/atlas.webp"}
json.dump(gen, open(GEN, "w"), indent=1)
print(f"{len(idx)} prévias num atlas {atlas.width}x{atlas.height}, {os.path.getsize(path) / 1024:.0f} KB")
