# Quadros-âncora para refazer em alta definição, nos trechos do filme que ficam longe de um keyframe.
# Exporta cada âncora em PNG 16:9 de 1920 × 1080 para assets/ancoras/fonte/ (aNNNN_trecho.png, NNNN = o
# quadro no filme) e grava assets/ancoras/lista.txt (quadro, trecho, fonte usada e motivo).
# Fonte: a que tiver mais detalhe fino entre o quadro de 1080p do vídeo e o cache do upscale
# (scripts/.cache/up, 3840, reduzido a 1920); as duas estão no mesmo referencial do quadro do filme.
# As versões refeitas voltam em assets/ancoras/hd/ com o mesmo nome, em 2720 × 1530, e entram pelo
# scripts/extend_stills.py --ancoras (detalhe levado aos vizinhos) ou pelo scripts/build_ancoras.py (imagem
# de repouso ou imagem fixa de um capítulo); a coluna "uso" da lista diz qual.
# Uso: python -X utf8 scripts/export_ancoras.py
import hashlib
import json
import os
import sys

import cv2
import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import build_frames as B  # noqa: E402
import extend_stills as X  # noqa: E402

OUT = "assets/ancoras"
# (quadro, motivo). No máximo 16, a cada 12 a 16 quadros nos trechos moles, primeiro onde o texto para.
ANCHORS = [
    (30, "estúdio, entre o alcance do kf01 (até 24) e o do kf01b (a partir de 47)"),
    (41, "estúdio, idem; a maquete já maior no quadro"),
    (191, "cobertura: onde a transição T2 entrega o filme e o capítulo começa"),
    (200, "cobertura: é a imagem fixa do capítulo no modo sem animação (data-bg-frame)"),
    (213, "cobertura: ponto de repouso do capítulo (470 vh), o texto fica parado aqui"),
    (226, "cobertura: meio da entrada do drone"),
    (239, "cobertura: fim da entrada, antes do montante"),
    (262, "sala: primeiro quadro depois do montante, o capítulo começa aqui"),
    (275, "sala: antes do alcance do kf03 (que começa em 287)"),
    (340, "lazer: a travessia da sala, depois do alcance do kf03 (até 320)"),
    (392, "lazer: subida da escada, primeiros itens de lazer"),
    (411, "lazer: é a imagem fixa do capítulo no modo sem animação (data-bg-frame)"),
    (423, "lazer: subida, entre a imagem fixa e o repouso"),
    (435, "lazer: ponto de repouso do capítulo (872 vh), o texto fica parado aqui"),
    (450, "rooftop: a câmera desacelerando para a piscina"),
    (465, "rooftop: antes do alcance do kf04 (que começa em 479)"),
]
# O que cada âncora refeita faz no site (coluna "uso" da lista). As que não estão aqui ficam de fora: a
# câmera anda rápido demais nelas para a homografia levar o detalhe aos vizinhos, e um quadro nítido
# sozinho no meio de um trecho mole piscaria no scroll. Entram quando houver propagação por fluxo óptico.
USE = {
    30: "ENTROU, detalhe por homografia (extend_stills.py --ancoras): a câmera anda devagar no estúdio e a âncora alcança os quadros 16 a 40",
    41: "ENTROU, detalhe por homografia (extend_stills.py --ancoras): alcança os quadros 33 a 51; com a 30, fecha o buraco entre o kf01 e o kf01b",
    200: "ENTROU, imagem fixa da Cobertura no modo sem animação (build_ancoras.py): não depende de alcance",
    213: "ENTROU, imagem de repouso da Cobertura (build_ancoras.py): só aparece com o filme parado no repouso; sem alcance (0 vizinhos)",
    411: "ENTROU, imagem fixa do Lazer no modo sem animação (build_ancoras.py): não depende de alcance",
    435: "ENTROU, imagem de repouso do Lazer (build_ancoras.py): só aparece com o filme parado no repouso; sem alcance (0 vizinhos)",
}
OUT_OF = "de fora: sem alcance por homografia (espera a propagação por fluxo óptico)"


def fine(bgr):
    """detalhe na banda mais fina (variância do Laplaciano), no miolo do quadro."""
    g = cv2.cvtColor(bgr, cv2.COLOR_BGR2GRAY).astype(np.float32)
    return float(cv2.Laplacian(g, cv2.CV_32F)[B.H // 4:3 * B.H // 4, B.W // 4:3 * B.W // 4].var())


def main():
    assert len(ANCHORS) <= 16
    gen = json.load(open(B.GEN, encoding="utf-8"))
    src, _ = X.sequence(gen)
    B.setup_junctions()
    os.makedirs(os.path.join(OUT, "fonte"), exist_ok=True)
    os.makedirs(os.path.join(OUT, "hd"), exist_ok=True)
    raw = {}
    for v in sorted({src[g][1] for g, _ in ANCHORS}):
        ns = {src[g][2]: g for g, _ in ANCHORS if src[g][1] == v}
        for n, im in B.read_frames(v, set(ns)).items():
            raw[ns[n]] = im
    lines = ["quadro\ttrecho\tarquivo\tfonte\tmotivo\tuso"]
    for g, why in ANCHORS:
        seg = src[g][0]
        comp = cv2.imread(os.path.join(B.COMPOSED, f"{g:04d}.png"))
        key = hashlib.sha1(B.UP_MODEL.encode() + comp.tobytes()).hexdigest()[:20]
        up = cv2.imread(os.path.join(B.UP_CACHE, key + ".png"))
        cands = {"vídeo 1080p": raw[g]}
        if up is not None:
            cands["cache do upscale"] = cv2.resize(up, (B.W, B.H), interpolation=cv2.INTER_AREA)
        score = {k: fine(im) for k, im in cands.items()}
        best = max(score, key=score.get)
        name = f"a{g:04d}_{seg}.png"
        cv2.imwrite(os.path.join(OUT, "fonte", name), cands[best], [cv2.IMWRITE_PNG_COMPRESSION, 3])
        lines.append(f"{g}\t{seg}\t{name}\t{best}\t{why}\t{USE.get(g, OUT_OF)}")
        print(f"{name}: {best} ({' · '.join(f'{k} {v:.0f}' for k, v in score.items())})")
    with open(os.path.join(OUT, "lista.txt"), "w", encoding="utf-8", newline="\n") as fh:
        fh.write("\n".join(lines) + "\n\nVersões refeitas: assets/ancoras/hd/<mesmo nome>, em 2720 × 1530.\n")
    print(f"{len(ANCHORS)} âncoras em {OUT}/fonte · {OUT}/lista.txt")


if __name__ == "__main__":
    main()
