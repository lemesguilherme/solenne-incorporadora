# Imagens de repouso e imagens fixas feitas das âncoras refeitas em alta definição (assets/ancoras/hd,
# 2720 × 1530, o mesmo nome e o mesmo quadro de assets/ancoras/fonte; veja scripts/export_ancoras.py).
#
# REST: o quadro é o ponto de repouso de um capítulo (onde o texto fica parado), mas a câmera anda
#   rápido demais ali para a homografia levar o detalhe aos vizinhos (scripts/extend_stills.py). A âncora
#   entra só como imagem de repouso: o site a mostra com o filme parado no repouso e a tira ao voltar a
#   rolar (src/film.ts). Vai para "stills" em src/generated.json, com "rest": true.
# FIXED: o quadro é a imagem fixa de um capítulo no modo sem animação (data-bg-frame, src/main.ts). Vai
#   para "fixed" em src/generated.json.
#
# Mesmo princípio das imagens de repouso dos keyframes: o tom (passa-baixa) é o do quadro do filme, e da
# âncora vem só a textura, levada ao referencial do quadro pela homografia medida na conferência de
# alinhamento (fração de pixel). Trocar o quadro pela imagem nunca muda a cor nem a posição de nada.
# Séries iguais às dos keyframes: 2720, -l (4080, o mesmo upscale) e -p (o recorte em pé, na posição do
# recorte daquele quadro), em AVIF e WebP, com um hash do conteúdo no nome (a pasta tem cache de 1 ano).
#
# Requer o cache de um `npm run assets` (scripts/.cache/composed).
# Roda depois do build_frames.py (que preserva estas entradas) e antes do extend_stills.py.
# Uso: python -X utf8 scripts/build_ancoras.py
import glob
import json
import os
import sys

import cv2
import numpy as np
from PIL import Image

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import build_frames as B  # noqa: E402
import build_ambientes as AM  # noqa: E402
import extend_stills as X  # noqa: E402

REST = [213, 435]  # repousos de Cobertura (470 vh) e Lazer (872 vh)
FIXED = [200, 411]  # imagens fixas de Cobertura e Lazer no modo sem animação
AVIF_Q = 65
SFX = [k + e for k in ("", "-l", "-p") for e in (".avif", ".webp")]


def save(path, u8, q):
    """Grava <path>.avif e <path>.webp; devolve os KB de cada um."""
    tmp = path + ".avif.tmp"
    Image.fromarray(cv2.cvtColor(u8, cv2.COLOR_BGR2RGB)).save(tmp, "AVIF", quality=AVIF_Q, speed=4, max_threads=4)
    os.replace(tmp, path + ".avif")
    B.webp(path + ".webp", u8, q)
    return "/".join(str(round(os.path.getsize(f"{path}.{e}") / 1024)) for e in ("avif", "webp"))


def build(g, gen, src):
    found = glob.glob(os.path.join(X.ANCHOR_DIR, f"a{g:04d}_*.png"))
    if len(found) != 1:
        raise SystemExit(f"âncora do quadro {g}: esperado um arquivo a{g:04d}_<trecho>.png em {X.ANCHOR_DIR}")
    hd = cv2.imread(found[0])
    if hd is None or (hd.shape[1], hd.shape[0]) != X.ANCHOR_SIZE:
        raise SystemExit(f"{found[0]}: precisa ter {X.ANCHOR_SIZE[0]} × {X.ANCHOR_SIZE[1]}")
    assert src[g][0] != "studio", "no estúdio a imagem precisaria do gesso exato fora da maquete"
    hm, d, cc = X.align_anchor(hd, X.composed_gray(g))
    if d > X.ANCHOR_MAX or cc < X.ANCHOR_CC:
        raise SystemExit(f"{found[0]}: desalinhada (deslocamento {d:.2f} px, correlação {cc:.3f}; limites {X.ANCHOR_MAX} px e {X.ANCHOR_CC})")
    comp = cv2.imread(os.path.join(B.COMPOSED, f"{g:04d}.png"))
    if comp is None:
        raise SystemExit(f"quadro composto {g:04d} fora do cache: rode npm run assets")
    Wf, Hf = X.ANCHOR_SIZE
    k = Wf / B.W
    s = B.SIGMA * k
    # tom do quadro do filme; textura da âncora, no referencial do quadro
    M = X.scale(k) @ hm @ np.linalg.inv(X.scale(k))
    tex = cv2.warpPerspective(hd.astype(np.float32), M, (Wf, Hf), flags=cv2.INTER_LANCZOS4, borderMode=cv2.BORDER_REFLECT)
    tone_hd = B.lowpass(tex, s)
    tone = B.lowpass(cv2.resize(comp, (Wf, Hf), interpolation=cv2.INTER_CUBIC).astype(np.float32), s)
    img = np.clip(tone + tex - tone_hd + 0.5, 0, 255).astype(np.uint8)
    name = f"a{g:04d}"
    base = os.path.join(B.OUT_S, name)
    kb = [save(base, img, 86)]
    big = np.clip(B.upscale_still(img, name) + 0.5, 0, 255).astype(np.uint8)
    Hl, Wl = big.shape[:2]
    kb.append(save(base + "-l", big, 84))
    # recorte em pé: a mesma janela do quadro, na escala da versão ampliada
    kl = Wl / B.W
    pw = round(B.PORTRAIT_W * kl)
    px = round(round(gen["portrait"]["x"][g - 1] * B.W / 1280) * kl)
    kb.append(save(base + "-p", big[:, px:px + pw], 84))
    u = AM.url(AM.stamp(base, SFX))
    print(f"{name} ({src[g][0]}): deslocamento {d:.2f} px, correlação {cc:.3f}, diferença de tom corrigida {float(np.abs(tone - tone_hd).mean()):.1f}/255"
          f" · KB (avif/webp): 2720 {kb[0]} · {Wl} {kb[1]} · em pé {pw}×{Hl} {kb[2]} · {u}")
    return {"name": name, "frame": g, "file": f"{u}.webp", "w": Wf, "h": Hf, "avif": True,
            "l": {"file": f"{u}-l.webp", "w": Wl, "h": Hl},
            "portrait": {"file": f"{u}-p.webp", "x": px / kl * 1280 / B.W, "w": B.PORTRAIT_W * 1280 / B.W}}


def main():
    gen = json.load(open(B.GEN, encoding="utf-8"))
    src, _ = X.sequence(gen)
    os.makedirs(B.OUT_S, exist_ok=True)
    rest = [dict(build(g, gen, src), rest=True) for g in REST]
    fixed = [build(g, gen, src) for g in FIXED]
    gen["stills"] = sorted([s for s in gen["stills"] if not s.get("rest")] + rest, key=lambda s: s["frame"])
    gen["fixed"] = fixed
    json.dump(gen, open(B.GEN, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    print(f"{B.GEN}: repouso em {[s['frame'] for s in rest]}, imagem fixa em {[s['frame'] for s in fixed]}")


if __name__ == "__main__":
    main()
