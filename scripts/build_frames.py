# Gera os quadros do filme a partir dos 3 vídeos (1080p, 24 fps) e dos 4 keyframes (2720 px).
# Cada quadro é composto em 1920 (passos 1–3 abaixo) e depois passa por um upscale 2× com Real-ESRGAN
# e estabilização temporal (passo 4); as saídas saem da versão 3840 × 2160:
#   public/frames/NNNN.webp     desktop, 1920 px
#   public/frames-l/NNNN.webp   telas grandes / DPR 2, 2560 px (só onde a tela pede)
#   public/frames-m/NNNN.webp   celular deitado / tablet, 1280 px
#   public/frames-mp/NNNN.webp  celular em pé: a janela 720 × 1080 da fonte (1440 × 2160 na versão
#                               ampliada), centrada no assunto, em 1080 × 1620 (só os quadros ímpares,
#                               que o celular baixa)
#   public/stills/*.webp        imagens de repouso em 2720 px, a versão ampliada em 4080 (-l: telas
#                               grandes e a panorâmica da sala em pé) e o recorte em pé (-p, 1530 × 2295)
#   src/generated.json          mapa da sequência, caminho do recorte em pé e repousos
#
# 1) Cortes: os trechos em que um vídeo dissolve uma imagem na outra (fantasma) não entram.
#    As emendas entre vídeos repetem o quadro (o último de um é o primeiro do seguinte):
#    o primeiro de cada vídeo seguinte sai.
# 2) Keyframes: cada keyframe é o mesmo quadro de uma emenda/repouso, mais nítido, mas com outra
#    gradação de cor e contraste local. Trocar um pelo outro daria pulo de cor. Então os quadros
#    perto de cada keyframe recebem só a TEXTURA FINA dele (passa-alta), alinhada por homografia
#    (ECC) quadro a quadro; o tom e a cor (passa-baixa) continuam os do vídeo. O peso entra em
#    rampa, para a nitidez mudar aos poucos e nunca num salto.
# 3) Estúdio: achata a vinheta do fundo para #D9D5CD exato (o --gesso da página), ajustando uma
#    superfície polinomial só nos pixels de fundo, para o canvas sumir na página.
# 4) Upscale 2× com Real-ESRGAN (realesr-general-x4v3, redução de ruído 0,5, em ncnn na GPU; o modelo
#    sai de scripts/upscaler_model.py) e estabilização temporal: o detalhe fino de cada quadro é
#    misturado ao do quadro anterior, compensado pelo movimento, para a textura não cintilar. O tom
#    (passa-baixa) continua o do quadro composto, então as emendas e a gradação acertadas acima não
#    mudam. O upscale fica em cache por conteúdo (scripts/.cache/up): só os quadros que mudaram rodam de novo.
#    As imagens de repouso passam pelo mesmo upscale (de 2720 para 4080, cache em scripts/.cache/up_kf).
# Uso: npm run assets   (este script + build_previews.py)
#      python -X utf8 scripts/build_frames.py --stills   (só as imagens de repouso; os quadros ficam)
import hashlib
import json
import os
import shutil
import subprocess
import sys
import time

import cv2
import numpy as np

GESSO = np.array([0xD9, 0xD5, 0xCD], np.float32)  # RGB
VIDEOS = {
    "c1": "assets/video/cena1_maquete_vira_torre_1080p.mp4",
    "c2": "assets/video/cena2_drone_entra_cobertura_1080p.mp4",
    "c3": "assets/video/cena3_sobe_escada_piscina_noite_1080p.mp4",
}
# Trechos que entram no filme (índices do vídeo, 0-based, inclusivos), na ordem.
# Conferidos quadro a quadro (docs: pranchas em out/):
#   c1 57–92   maquete e torre sobrepostas (limpo a partir do 93)
#   c2 0, c3 0 repetem o último quadro do vídeo anterior
#   c2 31–43   a torre se dissolve numa cobertura de outro desenho (limpo a partir do 44)
#   c2 106–117 vaso do terraço sobreposto à oliveira, na travessia do vidro
#   c3 50–63   sala sobreposta à escada (limpo a partir do 64)
SEGMENTS = [
    ("studio", "c1", 0, 56),
    ("tower", "c1", 93, 189),
    ("approach", "c2", 1, 30),
    ("penthouse", "c2", 44, 105),
    ("living", "c2", 118, 189),
    ("crossing", "c3", 1, 49),
    ("rooftop", "c3", 64, 189),
]
GHOSTS = {"c1": [(57, 92)], "c2": [(31, 43), (106, 117)], "c3": [(50, 63)]}

# Keyframes: quadro-âncora (idêntico ao keyframe) e o peso da textura dele em cada trecho.
# Rampa: (vídeo, de, até, peso_de, peso_até), com suavização (smoothstep).
KEYFRAMES = [
    {"name": "kf01", "file": "assets/keyframes/01_maquete_estudio.jpg", "anchor": ("c1", 0),
     "weights": [("c1", 0, 56, 1, 1)]},
    # a mesma maquete no último quadro do estúdio: é a camada congelada da T1 (em 2720, nítida)
    {"name": "kf01b", "file": "assets/keyframes/01_maquete_estudio.jpg", "anchor": ("c1", 56), "weights": []},
    {"name": "kf02", "file": "assets/keyframes/02_torre_entardecer.jpg", "anchor": ("c1", 189),
     "weights": [("c1", 165, 183, 0, 1), ("c1", 183, 189, 1, 1), ("c2", 1, 5, 1, 0)]},
    {"name": "kf03", "file": "assets/keyframes/03_interior_cobertura.jpg", "anchor": ("c2", 189),
     "weights": [("c2", 143, 150, 0, 1), ("c2", 150, 189, 1, 1), ("c3", 1, 7, 1, 0)]},
    {"name": "kf04", "file": "assets/keyframes/04_cobertura_noite.jpg", "anchor": ("c3", 189),
     "weights": [("c3", 164, 175, 0, 1), ("c3", 175, 189, 1, 1)]},
]
SIGMA = 3.0  # px na escala 1920: separação entre tom (vídeo) e textura (keyframe)
# Confiança no alinhamento: o peso da textura cai suave entre estas correlações (nunca liga/desliga
# de um quadro para o outro). As rampas acima terminam antes de o alinhamento degradar (a câmera
# anda e a paralaxe deixa de caber numa homografia).
CC_LO, CC_HI = 0.93, 0.96

# Emendas entre vídeos: o primeiro quadro de cada vídeo deveria ser idêntico ao último do anterior,
# mas foi regerado (deslocado ~0,7 px e com o tom de baixa frequência diferente). Nos JUNCTION_K
# primeiros quadros do vídeo seguinte, uma homografia alinha a imagem ao último quadro do anterior e a
# diferença de tom (passa-baixa larga) é somada; as duas correções somem em rampa, e a descontinuidade
# se dilui no movimento em vez de saltar de um quadro para o outro.
JUNCTIONS = [("c1", "c2"), ("c2", "c3")]
JUNCTION_K = 8
JUNCTION_SIGMA = 12.0

# Celular em pé: janela de 720 × 1080 px da fonte (cobre telas até 0,667 de largura/altura).
PORTRAIT_W = 720
# Centro horizontal do assunto (fração da largura). "auto" = medido nos quadros; números = chaves
# manuais por trecho (provisórias nas cenas que ainda não foram desenhadas).
PORTRAIT_KEYS = {
    "studio": "auto", "tower": "auto", "approach": "auto",
    "penthouse": [(44, 0.52), (105, 0.50)],
    "living": [(118, 0.50), (189, 0.60)],
    "crossing": [(1, 0.60), (49, 0.62)],
    "rooftop": [(64, 0.50), (189, 0.50)],
}

OUT, OUT_L, OUT_M, OUT_MP, OUT_S = "public/frames", "public/frames-l", "public/frames-m", "public/frames-mp", "public/stills"
GEN = "src/generated.json"
STATS = "scripts/.cache/stats.json"
W, H = 1920, 1080

# Upscale 2× (passo 4)
UP_DIR = os.path.expanduser(os.environ.get("REALESRGAN_DIR", "~/tools/realesrgan-ncnn-vulkan"))
UP_EXE = os.path.join(UP_DIR, "realesrgan-ncnn-vulkan.exe" if os.name == "nt" else "realesrgan-ncnn-vulkan")
UP_MODEL = "realesr-general-dn50-x4"  # saída 4×, reduzida para 2× (filtro de área)
UP_BATCH = 40  # quadros por chamada (a saída 4× em PNG ocupa ~50 MB por quadro no disco)
COMPOSED, UP_CACHE, UP_KF = "scripts/.cache/composed", "scripts/.cache/up", "scripts/.cache/up_kf"
# Para a extensão das imagens de repouso (scripts/extend_stills.py, que roda depois deste script):
# o quadro-âncora de cada keyframe como este script o gravou (a nitidez da imagem de repouso é acertada
# por ele, e a extensão troca esse quadro em public/) e a imagem de repouso ampliada, sem compressão.
ANCHOR_CACHE, STILL_CACHE = "scripts/.cache/anchor", "scripts/.cache/still"
W2, H2 = 2 * W, 2 * H
STAB_A = 0.35  # peso do quadro anterior no detalhe fino
STAB_SIGMA = 2.0  # px na grade 2×: separação entre detalhe fino e o resto
TONE_SIGMA = 4.0  # px na grade 2×: abaixo disso o tom vem do quadro composto
PORTRAIT_OUT = (1080, 1620)
STILL_L = 1.5  # imagens de repouso ampliadas: 2720 → 4080 (recorte em pé de 1530 × 2295)
STILLS_ONLY = "--stills" in sys.argv
ONES = np.ones((H, W), np.float32)
CORE = (slice(60, -60), slice(60, -60))  # miolo do quadro, para medir energia longe das bordas


def smoothstep(t):
    t = min(1.0, max(0.0, t))
    return t * t * (3 - 2 * t)


def weight(kf, vid, n):
    for v, a, b, w0, w1 in kf["weights"]:
        if v == vid and a <= n <= b:
            return w0 + (w1 - w0) * (smoothstep((n - a) / (b - a)) if b > a else 1)
    return 0.0


FIX = {}  # vídeo → correção da emenda com o anterior (preenchido em setup_junctions)


def fix_junction(vid, n, im):
    """Aplica, nos primeiros quadros de um vídeo, a correção da emenda com o vídeo anterior."""
    j = FIX.get(vid)
    if not j or n < 1 or n > JUNCTION_K:
        return im
    w = 1 - smoothstep((n - 1) / (JUNCTION_K - 1))
    Wm = (np.eye(3) * (1 - w) + j["warp"] * w).astype(np.float32)
    # Lanczos: o deslocamento é subpixel, e o cúbico amoleceria o quadro justo onde a textura do
    # keyframe está saindo (a nitidez afundava por 2 quadros na emenda)
    f = cv2.warpPerspective(im.astype(np.float32), Wm, (W, H), flags=cv2.INTER_LANCZOS4 + cv2.WARP_INVERSE_MAP, borderMode=cv2.BORDER_REPLICATE)
    return np.clip(f + w * j["tone"], 0, 255).astype(np.uint8)


def read_frames(vid, wanted=None, raw=False):
    """Lê o vídeo em sequência (exato quadro a quadro) e devolve {n: BGR} dos pedidos (já com a
    correção da emenda, salvo raw=True)."""
    cap = cv2.VideoCapture(VIDEOS[vid])
    out, n = {}, 0
    last = max(wanted) if wanted else 10 ** 9
    while n <= last:
        ok, im = cap.read()
        if not ok:
            break
        if wanted is None or n in wanted:
            out[n] = im if raw else fix_junction(vid, n, im)
        n += 1
    return out


def setup_junctions():
    for a, b in JUNCTIONS:
        last = read_frames(a, {189}, raw=True)[189]
        first = read_frames(b, {0}, raw=True)[0]
        Wm, cc = ecc(first, last)
        al = cv2.warpPerspective(first.astype(np.float32), Wm, (W, H), flags=cv2.INTER_CUBIC + cv2.WARP_INVERSE_MAP, borderMode=cv2.BORDER_REPLICATE)
        tone = lowpass(last.astype(np.float32) - al, JUNCTION_SIGMA)
        FIX[b] = {"warp": Wm.astype(np.float64), "tone": tone}
        print(f"emenda {a}→{b}: cc {cc:.4f}, desloc ({Wm[0, 2]:.2f}, {Wm[1, 2]:.2f}) px, tom {np.abs(tone).mean():.2f}")


def ecc(src, dst, init=None):
    """Homografia que leva o referencial de dst ao de src (warp com WARP_INVERSE_MAP)."""
    a = cv2.cvtColor(src, cv2.COLOR_BGR2GRAY).astype(np.float32) / 255
    b = cv2.cvtColor(dst, cv2.COLOR_BGR2GRAY).astype(np.float32) / 255
    s = 0.5
    S = np.diag([s, s, 1]).astype(np.float32)
    Wm = np.eye(3, dtype=np.float32) if init is None else init.astype(np.float32)
    a2 = cv2.resize(a, None, fx=s, fy=s, interpolation=cv2.INTER_AREA)
    b2 = cv2.resize(b, None, fx=s, fy=s, interpolation=cv2.INTER_AREA)
    crit = (cv2.TERM_CRITERIA_EPS | cv2.TERM_CRITERIA_COUNT, 100, 1e-6)
    _, W2 = cv2.findTransformECC(b2, a2, (S @ Wm @ np.linalg.inv(S)).astype(np.float32), cv2.MOTION_HOMOGRAPHY, crit, None, 5)
    Wm = (np.linalg.inv(S) @ W2 @ S).astype(np.float32)
    crit = (cv2.TERM_CRITERIA_EPS | cv2.TERM_CRITERIA_COUNT, 50, 1e-6)
    cc, Wm = cv2.findTransformECC(b, a, Wm, cv2.MOTION_HOMOGRAPHY, crit, None, 5)
    return Wm, cc


def lowpass(x, s):
    return cv2.GaussianBlur(x, (0, 0), s)


_basis: dict = {}


def basis(h, w):
    if (h, w) not in _basis:
        gy, gx = np.mgrid[0:h, 0:w].astype(np.float32)
        gx = gx / w - 0.5
        gy = gy / h - 0.5
        _basis[(h, w)] = np.stack([np.ones_like(gx), gx, gy, gx * gx, gy * gy, gx * gy,
                                   gx ** 3, gy ** 3, gx * gx * gy, gx * gy * gy, gx ** 4, gy ** 4], -1)
    return _basis[(h, w)]


def flatten(bgr):
    """Achata a vinheta do estúdio para o gesso (#D9D5CD) exato. Entrada/saída BGR float32."""
    a = bgr
    h, w = a.shape[:2]
    lum = a @ np.array([0.114, 0.587, 0.299], np.float32)
    sat = a.max(-1) - a.min(-1)
    gyy, gxx = np.gradient(lum)
    bg = (lum > 165) & (sat < 22) & (np.hypot(gxx, gyy) < 2.0)
    step = 4 * max(1, round(w / 1280))
    m = bg[::step, ::step]
    B = basis(h, w)
    Bs = B[::step, ::step][m]
    out = np.empty_like(a)
    target = GESSO[::-1]  # BGR
    for c in range(3):
        coef, *_ = np.linalg.lstsq(Bs, a[::step, ::step, c][m], rcond=None)
        fit = B @ coef
        out[..., c] = a[..., c] * np.clip(target[c] / np.maximum(fit, 1), 0.85, 1.4)
    return out


def studio_mask(kf_small):
    """Máscara da maquete (1 = maquete e sombra de contato, 0 = fundo), tirada do keyframe do estúdio.
    O fundo do vídeo tem banding de compressão e, perto do fim, a cidade do fantasma começando a
    aparecer bem fraca; fora da maquete o quadro vira o gesso exato. A máscara vem do keyframe (estável)
    e é alinhada a cada quadro pela mesma homografia da textura: a borda não cintila."""
    flat = flatten(kf_small.astype(np.float32))
    dev = np.abs(flat - GESSO[::-1]).max(-1)
    dev = cv2.GaussianBlur(dev, (0, 0), 3)
    # limiar alto o bastante para deixar de fora a luz rebatida em volta da maquete e a linha
    # parede/chão do estúdio (que, achatadas, ficavam como halo e faixa de 1–2 níveis)
    m = np.clip((dev - 6.0) / 6.0, 0, 1)
    m = m * m * (3 - 2 * m)
    # só a maquete (o maior componente conectado): restos da vinheta nos cantos e a linha parede/chão
    # do keyframe não entram
    n, lab, st, _ = cv2.connectedComponentsWithStats((m > 0.02).astype(np.uint8))
    m = m * (lab == 1 + int(np.argmax(st[1:, cv2.CC_STAT_AREA])))
    m = cv2.dilate(m, np.ones((5, 5), np.uint8))
    return cv2.GaussianBlur(m, (0, 0), 3).astype(np.float32)


def subject_x(seg, bgr):
    """Centro horizontal do assunto (fração), medido numa versão reduzida do quadro."""
    sm = cv2.resize(bgr, (480, 270), interpolation=cv2.INTER_AREA)
    if seg == "studio":
        f = sm.astype(np.float32)
        lum = f @ np.array([0.114, 0.587, 0.299], np.float32)
        mask = ((lum < 165) | ((f.max(-1) - f.min(-1)) > 22))[: int(270 * 0.85)]
    else:  # torre: a madeira da fachada, na metade de cima (acima da cidade)
        hsv = cv2.cvtColor(sm, cv2.COLOR_BGR2HSV)
        mask = ((hsv[..., 0] > 5) & (hsv[..., 0] < 18) & (hsv[..., 1] > 110) & (hsv[..., 2] > 50))[: int(270 * 0.6)]
    cols = mask.sum(0).astype(np.float32)
    if cols.sum() < 50:
        return None
    cdf = np.cumsum(cols) / cols.sum()
    return float((np.searchsorted(cdf, 0.5) + 0.5) / 480)


def webp(path, bgr_u8, q):
    cv2.imwrite(path, bgr_u8, [cv2.IMWRITE_WEBP_QUALITY, q])


def upscale_all(count):
    """Upscale 2× de todos os quadros compostos, com cache por conteúdo. Devolve {g: caminho em 3840}."""
    os.makedirs(UP_CACHE, exist_ok=True)
    paths, todo = {}, {}
    for g in range(1, count + 1):
        im = cv2.imread(os.path.join(COMPOSED, f"{g:04d}.png"))
        key = hashlib.sha1(UP_MODEL.encode() + im.tobytes()).hexdigest()[:20]
        paths[g] = os.path.join(UP_CACHE, key + ".png")
        if not os.path.exists(paths[g]):
            todo[key] = g
    print(f"upscale: {len(todo)} de {count} quadros fora do cache")
    if todo and not os.path.exists(UP_EXE):
        raise SystemExit(f"Real-ESRGAN não encontrado em {UP_DIR} (veja scripts/upscaler_model.py)")
    keys = list(todo)
    t0 = time.time()
    for b in range(0, len(keys), UP_BATCH):
        src, dst = "scripts/.cache/up_in", "scripts/.cache/up_out"
        for d in (src, dst):
            shutil.rmtree(d, ignore_errors=True)
            os.makedirs(d)
        for k in keys[b:b + UP_BATCH]:
            shutil.copy(os.path.join(COMPOSED, f"{todo[k]:04d}.png"), os.path.join(src, k + ".png"))
        # o executável procura o modelo em models/, ao lado dele
        subprocess.run([UP_EXE, "-i", src, "-o", dst, "-n", UP_MODEL, "-s", "4", "-f", "png"],
                       check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        for k in keys[b:b + UP_BATCH]:
            big = cv2.imread(os.path.join(dst, k + ".png"))
            cv2.imwrite(os.path.join(UP_CACHE, k + ".png"), cv2.resize(big, (W2, H2), interpolation=cv2.INTER_AREA),
                        [cv2.IMWRITE_PNG_COMPRESSION, 1])
        print(f"  upscale {min(b + UP_BATCH, len(keys))}/{len(keys)}  {time.time() - t0:.0f}s")
    for d in ("scripts/.cache/up_in", "scripts/.cache/up_out"):
        shutil.rmtree(d, ignore_errors=True)
    # o cache guarda só a versão atual de cada quadro
    keep = {os.path.basename(p) for p in paths.values()}
    for f in os.listdir(UP_CACHE):
        if f not in keep:
            os.remove(os.path.join(UP_CACHE, f))
    return paths


def upscale_still(img, name):
    """Upscale de uma imagem de repouso (2720) para STILL_L× com o mesmo modelo, com cache por conteúdo.
    O tom (passa-baixa) continua o da imagem de 2720; do upscale vem só o detalhe."""
    os.makedirs(UP_KF, exist_ok=True)
    h, w = img.shape[:2]
    size = (round(w * STILL_L), round(h * STILL_L))
    key = hashlib.sha1(UP_MODEL.encode() + img.tobytes()).hexdigest()[:20]
    path = os.path.join(UP_KF, f"{name}-{key}.png")
    if not os.path.exists(path):
        if not os.path.exists(UP_EXE):
            raise SystemExit(f"Real-ESRGAN não encontrado em {UP_DIR} (veja scripts/upscaler_model.py)")
        src, dst = os.path.join(UP_KF, "in.png"), os.path.join(UP_KF, "out.png")
        cv2.imwrite(src, img, [cv2.IMWRITE_PNG_COMPRESSION, 1])
        subprocess.run([UP_EXE, "-i", src, "-o", dst, "-n", UP_MODEL, "-s", "4", "-f", "png"],
                       check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        big = cv2.resize(cv2.imread(dst), size, interpolation=cv2.INTER_AREA)
        cv2.imwrite(path, big, [cv2.IMWRITE_PNG_COMPRESSION, 1])
        for f in (src, dst):
            os.remove(f)
        for f in os.listdir(UP_KF):  # só a versão atual de cada imagem
            if f.startswith(name + "-") and f != os.path.basename(path):
                os.remove(os.path.join(UP_KF, f))
    up = cv2.imread(path).astype(np.float32)
    base = cv2.resize(img, size, interpolation=cv2.INTER_CUBIC).astype(np.float32)
    s = TONE_SIGMA * STILL_L / 2
    return lowpass(base, s) + up - lowpass(up, s)


class Stabilizer:
    """Estabilização temporal do detalhe fino na grade 2×: hf = (1 − a)·hf_atual + a·warp(hf_anterior),
    com o movimento medido (fluxo óptico DIS) nos quadros compostos em 1920. Onde o fluxo não é
    confiável (ida e volta não batem por mais de 0,5 px: oclusões, bordas que entram) fica o atual."""

    def __init__(self):
        self.dis = cv2.DISOpticalFlow_create(cv2.DISOPTICAL_FLOW_PRESET_MEDIUM)
        gx, gy = np.meshgrid(np.arange(W, dtype=np.float32), np.arange(H, dtype=np.float32))
        gx2, gy2 = np.meshgrid(np.arange(W2, dtype=np.float32), np.arange(H2, dtype=np.float32))
        self.grid, self.grid2 = (gx, gy), (gx2, gy2)
        self.reset()

    def reset(self):
        self.prev = None  # (cinza 1920 do quadro composto, detalhe fino estabilizado em 3840)

    def __call__(self, composed, up):
        lo = cv2.GaussianBlur(up, (0, 0), STAB_SIGMA)
        hf = up - lo
        g = cv2.cvtColor(composed, cv2.COLOR_BGR2GRAY)
        if self.prev is not None:
            pg, phf = self.prev
            fw = self.dis.calc(g, pg, None)  # atual → anterior
            bw = self.dis.calc(pg, g, None)
            gx, gy = self.grid
            bw_at = cv2.remap(bw, gx + fw[..., 0], gy + fw[..., 1], cv2.INTER_LINEAR)
            ok = (np.hypot(fw[..., 0] + bw_at[..., 0], fw[..., 1] + bw_at[..., 1]) < 0.5).astype(np.float32)
            ok = cv2.GaussianBlur(cv2.erode(ok, np.ones((3, 3), np.uint8)), (0, 0), 1.5)
            fw2 = cv2.resize(fw, (W2, H2)) * 2
            gx2, gy2 = self.grid2
            warped = cv2.remap(phf, gx2 + fw2[..., 0], gy2 + fw2[..., 1], cv2.INTER_LINEAR, borderMode=cv2.BORDER_REFLECT)
            a = (STAB_A * cv2.resize(ok, (W2, H2)))[..., None]
            hf = (1 - a) * hf + a * warped
        self.prev = (g, hf)
        return lo + hf


def main():
    t0 = time.time()
    # Mapa da sequência (1-based)
    seq = []  # [(seg, vid, n)]
    segs = []
    for name, vid, a, b in SEGMENTS:
        for g in GHOSTS[vid]:
            assert b < g[0] or a > g[1], f"trecho {name} inclui fantasma {g}"
        start = len(seq) + 1
        # corte = o trecho não continua o anterior (houve quadros com fantasma no meio). A emenda entre
        # dois vídeos (último de um → segundo do seguinte, o primeiro é repetido) é contínua.
        prev = seq[-1] if seq else None
        cut = bool(prev) and not ((prev[1] == vid and prev[2] == a - 1) or (prev[1] != vid and a == 1 and prev[2] == 189))
        seq += [(name, vid, n) for n in range(a, b + 1)]
        segs.append({"name": name, "video": vid, "src": [a, b], "from": start, "to": len(seq), "cut": cut})
    count = len(seq)
    G = {(vid, n): i + 1 for i, (_, vid, n) in enumerate(seq)}
    print(f"{count} quadros em {len(segs)} trechos")
    setup_junctions()

    # 1) Alinhamento dos keyframes (homografia por quadro, encadeada a partir da âncora)
    kfs = []
    for kf in KEYFRAMES:
        full = cv2.imread(kf["file"])
        small = cv2.resize(full, (W, H), interpolation=cv2.INTER_AREA)
        need = sorted((v, n) for (_, v, n) in seq if weight(kf, v, n) > 0)
        av, an = kf["anchor"]
        by_vid = {}
        for v, n in need + [(av, an)]:
            by_vid.setdefault(v, set()).add(n)
        frames = {v: read_frames(v, ns) for v, ns in by_vid.items()}
        warps, ccs = {}, {}
        Wa, cca = ecc(small, frames[av][an])
        warps[(av, an)], ccs[(av, an)] = Wa, cca
        # ordem: da âncora para fora (mesmo vídeo e, na emenda, o vídeo seguinte)
        order = sorted(need, key=lambda k: abs(G[k] - G[(av, an)]))
        for k in order:
            if k in warps:
                continue
            gk = G[k]
            # vizinho já alinhado mais próximo da âncora
            prev = min((p for p in warps if p in G), key=lambda p: abs(G[p] - gk))
            try:
                Wm, cc = ecc(small, frames[k[0]][k[1]], warps[prev])
            except cv2.error:
                Wm, cc = warps[prev], 0.0
            warps[k], ccs[k] = Wm, cc
        bad = [(k, round(c, 3)) for k, c in ccs.items() if c < CC_HI]
        print(f"{kf['name']}: {len(need)} quadros alinhados, cc mín {min(ccs.values()):.4f}" + (f", abaixo de {CC_HI}: {bad}" if bad else ""))
        hp_k = small.astype(np.float32) - lowpass(small.astype(np.float32), SIGMA)
        # Ganho da textura: o vídeo tem mais energia de alta frequência que o keyframe reduzido (realce
        # de nitidez da fonte). Sem igualar, o quadro "amolece" onde a textura do keyframe entra e
        # "endurece" onde ela sai. O ganho iguala a energia no quadro-âncora.
        va = frames[av][an].astype(np.float32)
        hp_v = va - lowpass(va, SIGMA)
        hp_kw = cv2.warpPerspective(hp_k, Wa, (W, H), flags=cv2.INTER_CUBIC + cv2.WARP_INVERSE_MAP, borderMode=cv2.BORDER_REFLECT)
        m = (slice(40, -40), slice(40, -40))
        gain = float(hp_v[m].std() / max(1e-6, hp_kw[m].std()))
        print(f"   ganho da textura: {gain:.2f}")
        kfs.append({**kf, "full": full, "small": small, "warps": warps, "ccs": ccs, "hp": hp_k * gain, "gain": gain})
    k01 = kfs[0]
    MASK = studio_mask(k01["small"])

    def mask_at(n):
        """Máscara da maquete no quadro c1/n (referencial do quadro, 1920)."""
        Wm = k01["warps"].get(("c1", n))
        if Wm is None:
            Wm, _ = ecc(k01["small"], read_frames("c1", {n})[n])
            k01["warps"][("c1", n)] = Wm
        return cv2.warpPerspective(MASK, Wm, (W, H), flags=cv2.INTER_LINEAR + cv2.WARP_INVERSE_MAP, borderMode=cv2.BORDER_CONSTANT, borderValue=0)

    # 2) Caminho do recorte em pé
    xs = np.full(count, np.nan)
    for v in VIDEOS:
        ns = {n for (_, vv, n) in seq if vv == v}
        fr = read_frames(v, ns)
        for (seg, vv, n) in seq:
            if vv != v:
                continue
            keys = PORTRAIT_KEYS[seg]
            if keys == "auto":
                x = subject_x(seg, fr[n])
            else:
                x = float(np.interp(n, [k[0] for k in keys], [k[1] for k in keys]))
            xs[G[(v, n)] - 1] = np.nan if x is None else x
        del fr
    for s in segs:  # preenche lacunas e suaviza dentro de cada trecho (nunca através de um corte)
        sl = slice(s["from"] - 1, s["to"])
        seg = xs[sl]
        ok = ~np.isnan(seg)
        seg = np.interp(np.arange(len(seg)), np.flatnonzero(ok), seg[ok])
        seg = cv2.GaussianBlur(seg.reshape(-1, 1).astype(np.float32), (1, 0), 6, borderType=cv2.BORDER_REPLICATE).ravel()
        xs[sl] = seg
    half = PORTRAIT_W / 2 / W
    xs = np.clip(xs, half, 1 - half)
    crop_x = np.round(xs * W - PORTRAIT_W / 2).astype(int)  # px da fonte 1920

    # 3) Quadros compostos, em 1920 (scripts/.cache/composed)
    for d in (OUT_S,) if STILLS_ONLY else (OUT, OUT_L, OUT_M, OUT_MP, OUT_S, COMPOSED, ANCHOR_CACHE):
        shutil.rmtree(d, ignore_errors=True)
        os.makedirs(d)
    os.makedirs(STILL_CACHE, exist_ok=True)
    anchors = {G[kf["anchor"]] for kf in KEYFRAMES}
    os.makedirs(os.path.dirname(STATS), exist_ok=True)
    stats = []
    sizes = {OUT: 0, OUT_L: 0, OUT_M: 0, OUT_MP: 0}
    for v in () if STILLS_ONLY else VIDEOS:
        ns = {n for (_, vv, n) in seq if vv == v}
        cap = cv2.VideoCapture(VIDEOS[v])
        n = 0
        while True:
            ok, im = cap.read()
            if not ok or n > max(ns):
                break
            if n in ns:
                im = fix_junction(v, n, im)
                g = G[(v, n)]
                seg = seq[g - 1][0]
                f = im.astype(np.float32)
                hp = f - lowpass(f, SIGMA)
                low = f - hp
                mix = hp.copy()
                wsum = 0.0
                e_target = 0.0
                for kf in kfs:
                    w = weight(kf, v, n)
                    w *= smoothstep((kf["ccs"].get((v, n), 0) - CC_LO) / (CC_HI - CC_LO))
                    if w <= 0:
                        continue
                    Wm = kf["warps"][(v, n)]
                    kw = cv2.warpPerspective(kf["hp"], Wm, (W, H),
                                             flags=cv2.INTER_CUBIC + cv2.WARP_INVERSE_MAP, borderMode=cv2.BORDER_REFLECT)
                    # onde a câmera já andou para fora do keyframe não há textura dele: só o vídeo
                    valid = cv2.warpPerspective(ONES, Wm, (W, H), flags=cv2.INTER_LINEAR + cv2.WARP_INVERSE_MAP,
                                                borderMode=cv2.BORDER_CONSTANT, borderValue=0)
                    valid = cv2.GaussianBlur(cv2.erode(valid, np.ones((17, 17), np.uint8)), (0, 0), 6)
                    mix = mix + (w * valid)[..., None] * (kw - mix)
                    wsum += w
                    e_target += w * float(kw[CORE].std())
                if 0 < wsum < 1:
                    # Mistura que preserva energia: duas texturas finas pouco correlacionadas (vídeo e
                    # keyframe) somadas com pesos w e 1 − w perdem detalhe no meio da rampa (com w = 0,5
                    # sobra ~0,71), um "buraco" de nitidez como o de um crossfade. Reescala a textura
                    # misturada para a energia interpolada entre as duas.
                    e_target += (1 - wsum) * float(hp[CORE].std())
                    mix *= e_target / max(1e-6, float(mix[CORE].std()))
                f = low + mix
                if seg == "studio":
                    m = mask_at(n)[..., None]
                    f = m * flatten(f) + (1 - m) * GESSO[::-1]
                out = np.clip(f + 0.5, 0, 255).astype(np.uint8)
                cv2.imwrite(os.path.join(COMPOSED, f"{g:04d}.png"), out, [cv2.IMWRITE_PNG_COMPRESSION, 1])
                stats.append({"g": g, "video": v, "n": n, "w": round(wsum, 3)})
                if g % 50 == 0:
                    print(f"  {g}/{count}  {time.time() - t0:.0f}s")
            n += 1

    # 4) Upscale 2×, estabilização temporal e saídas
    ups = {} if STILLS_ONLY else upscale_all(count)
    stab = Stabilizer()
    cuts = {s["from"] for s in segs if s["cut"]}
    for g in range(1, 0 if STILLS_ONLY else count + 1):
        if g in cuts:  # nada atravessa um corte, nem a estabilização
            stab.reset()
        comp = cv2.imread(os.path.join(COMPOSED, f"{g:04d}.png"))
        up = cv2.imread(ups[g]).astype(np.float32)
        # o tom (passa-baixa) é o do quadro composto; do upscale vem só o detalhe
        base = cv2.resize(comp, (W2, H2), interpolation=cv2.INTER_CUBIC).astype(np.float32)
        up = lowpass(base, TONE_SIGMA) + up - lowpass(up, TONE_SIGMA)
        f = stab(comp, up)
        seg, v, n = seq[g - 1]
        if seg == "studio":  # fora da maquete, o gesso exato (o upscale não pode deixar grão no fundo)
            m = cv2.resize(mask_at(n), (W2, H2), interpolation=cv2.INTER_LINEAR)[..., None]
            f = m * f + (1 - m) * GESSO[::-1]
        out = np.clip(f + 0.5, 0, 255).astype(np.uint8)
        p = f"{g:04d}.webp"
        webp(os.path.join(OUT, p), cv2.resize(out, (W, H), interpolation=cv2.INTER_AREA), 82)
        webp(os.path.join(OUT_L, p), cv2.resize(out, (2560, 1440), interpolation=cv2.INTER_AREA), 80)
        webp(os.path.join(OUT_M, p), cv2.resize(out, (1280, 720), interpolation=cv2.INTER_AREA), 74)
        for d in (OUT, OUT_L, OUT_M):
            sizes[d] += os.path.getsize(os.path.join(d, p))
        if g in anchors:
            shutil.copy(os.path.join(OUT, p), os.path.join(ANCHOR_CACHE, p))
        if g % 2 == 1:  # o celular carrega 1, 3, 5…
            x0 = 2 * crop_x[g - 1]
            crop = cv2.resize(out[:, x0:x0 + 2 * PORTRAIT_W], PORTRAIT_OUT, interpolation=cv2.INTER_AREA)
            webp(os.path.join(OUT_MP, p), crop, 80)
            sizes[OUT_MP] += os.path.getsize(os.path.join(OUT_MP, p))
        if g % 50 == 0:
            print(f"  saídas {g}/{count}  {time.time() - t0:.0f}s")

    # 4) Imagens de repouso em 2720: mesmo princípio (tom do quadro-âncora, textura do keyframe)
    stills = []
    for kf in kfs:
        av, an = kf["anchor"]
        anchor = read_frames(av, {an})[an].astype(np.float32)
        full = kf["full"].astype(np.float32)
        Hf, Wf = full.shape[:2]
        k = Wf / W
        S = np.diag([k, k, 1])
        Wfull = (S @ kf["warps"][(av, an)] @ np.linalg.inv(S)).astype(np.float32)
        kw = cv2.warpPerspective(full, Wfull, (Wf, Hf), flags=cv2.INTER_CUBIC + cv2.WARP_INVERSE_MAP, borderMode=cv2.BORDER_REFLECT)
        up = cv2.resize(anchor, (Wf, Hf), interpolation=cv2.INTER_CUBIC)
        s = SIGMA * k
        low = lowpass(up, s)
        hp = (kw - lowpass(kw, s)) * kf["gain"]
        # a energia da textura em 2720 não é a mesma depois de reduzida: acerta para a imagem de
        # repouso, reduzida a 1920, ter a mesma nitidez do quadro do site no mesmo ponto
        site = cv2.imread(os.path.join(ANCHOR_CACHE, f"{G[(av, an)]:04d}.webp")).astype(np.float32)
        hf = lambda x: float(np.abs(cv2.cvtColor(np.clip(x, 0, 255).astype(np.uint8), cv2.COLOR_BGR2GRAY).astype(np.float32)
                                    - cv2.GaussianBlur(cv2.cvtColor(np.clip(x, 0, 255).astype(np.uint8), cv2.COLOR_BGR2GRAY).astype(np.float32), (0, 0), 1.2)).mean())
        studio = av == "c1" and an <= 56
        if studio:
            ms = cv2.resize(mask_at(an), (Wf, Hf), interpolation=cv2.INTER_LINEAR)[..., None]
            flat_g = lambda x: ms * flatten(x) + (1 - ms) * GESSO[::-1]
        for _ in range(3):
            img = flat_g(low + hp) if studio else low + hp
            # mede depois da compressão, como o site mostra
            enc = cv2.imdecode(cv2.imencode(".webp", np.clip(img + 0.5, 0, 255).astype(np.uint8), [cv2.IMWRITE_WEBP_QUALITY, 86])[1], cv2.IMREAD_COLOR)
            down = cv2.resize(enc, (W, H), interpolation=cv2.INTER_AREA).astype(np.float32)
            hp *= hf(site) / max(1e-6, hf(down))
        img = flat_g(low + hp) if studio else low + hp
        img = np.clip(img + 0.5, 0, 255).astype(np.uint8)
        g = G.get((av, an))
        file = f"{kf['name']}.webp"
        webp(os.path.join(OUT_S, file), img, 86)
        # versão ampliada (mesmo upscale dos quadros): telas grandes e o celular em pé
        big = upscale_still(img, kf["name"])
        Hl, Wl = big.shape[:2]
        if studio:  # fora da maquete, o gesso exato
            ml = cv2.resize(mask_at(an), (Wl, Hl), interpolation=cv2.INTER_LINEAR)[..., None]
            big = ml * big + (1 - ml) * GESSO[::-1]
        big = np.clip(big + 0.5, 0, 255).astype(np.uint8)
        cv2.imwrite(os.path.join(STILL_CACHE, f"{kf['name']}.png"), big, [cv2.IMWRITE_PNG_COMPRESSION, 1])
        lfile = f"{kf['name']}-l.webp"
        webp(os.path.join(OUT_S, lfile), big, 84)
        # recorte em pé: a mesma janela do quadro-âncora, na escala da versão ampliada
        kl = Wl / W
        pw = round(PORTRAIT_W * kl)
        px = round(crop_x[g - 1] * kl)
        pfile = f"{kf['name']}-p.webp"
        webp(os.path.join(OUT_S, pfile), big[:, px:px + pw], 84)
        stills.append({"name": kf["name"], "frame": g, "file": f"/stills/{file}", "w": Wf, "h": Hf,
                       "l": {"file": f"/stills/{lfile}", "w": Wl, "h": Hl},
                       "portrait": {"file": f"/stills/{pfile}", "x": px / kl * 1280 / W, "w": PORTRAIT_W * 1280 / W}})
        kb = lambda f: os.path.getsize(os.path.join(OUT_S, f)) / 1024
        print(f"{kf['name']}: repouso no quadro {g}, {kb(file):.0f} KB · {Wl}×{Hl} {kb(lfile):.0f} KB · em pé {pw}×{Hl} {kb(pfile):.0f} KB")

    if not STILLS_ONLY:
        json.dump(stats, open(STATS, "w"))
    gen = json.load(open(GEN)) if os.path.exists(GEN) else {}
    gen["frames"] = {"count": count, "segments": segs}
    gen["portrait"] = {"dir": "/frames-mp", "w": PORTRAIT_W * 1280 / W,
                       "x": [round(float(x) * 1280 / W, 2) for x in crop_x]}
    # as âncoras de repouso (scripts/build_ancoras.py) não são feitas aqui: ficam como estão
    gen["stills"] = sorted(stills + [s for s in gen.get("stills", []) if s.get("rest")], key=lambda s: s["frame"])
    json.dump(gen, open(GEN, "w"), indent=1)
    mb = {k: round(v / 1e6, 1) for k, v in sizes.items()}
    print(f"ok em {time.time() - t0:.0f}s · MB: {mb}")


if __name__ == "__main__":
    main()
