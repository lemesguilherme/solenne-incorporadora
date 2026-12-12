# Estende cada imagem de repouso aos quadros vizinhos do filme.
# Parado num repouso, o site mostra a imagem de repouso (2720 px, com a textura do keyframe). Um quadro
# antes, mostrava o quadro do vídeo ampliado, bem mais mole: a nitidez caía justo na chegada ao repouso.
# Perto de cada keyframe a câmera anda pouco, e o quadro é, com erro de fração de pixel, uma homografia
# do quadro-âncora. Nesses quadros o detalhe fino passa a vir da própria imagem de repouso, levada ao
# quadro pela homografia; o tom (passa-baixa) continua o do quadro. É a ideia do track.py, aplicada à
# imagem em vez de ao overlay.
#
# 1) Medida (por keyframe, para trás e para a frente, sem atravessar corte): homografia do quadro-âncora
#    para cada vizinho, no próprio vídeo (features SIFT + RANSAC para partir, ECC para refinar), e o erro
#    que sobra: fluxo óptico entre o quadro e a âncora alinhada, só nos pixels de borda (onde o fluxo é
#    confiável), mediana em cada célula de uma grade 4 × 4; vale a pior célula, que é sempre uma da
#    periferia do assunto, onde a paralaxe aparece primeiro.
# 2) Peso: 1 até E_LO px de erro, caindo em rampa suave até 0 em E_HI px, e nunca volta a subir ao se
#    afastar do keyframe. No meio da rampa as duas texturas (a do quadro e a do repouso) são misturadas
#    preservando a energia, como no build_frames. As homografias são suavizadas no tempo (ajuste
#    quadrático local dos cantos): o detalhe anda liso, sem o ruído do alinhamento quadro a quadro.
# 3) Aplicação na saída final de cada quadro (3840 × 2160, depois da estabilização), refeita a partir do
#    cache como no build_avif. Regrava só os WebP dos quadros estendidos, nas quatro séries, e apaga os
#    AVIF correspondentes (scripts/build_avif.py refaz só os que faltam). O plano fica em
#    scripts/.cache/extend.json e, em src/generated.json ("extend"), a versão que o site põe na URL dos
#    quadros trocados (o cache deles é de 1 ano).
#
# Âncoras em alta definição (preparado, DESLIGADO por padrão; só entra com --ancoras): quadros do meio
# dos trechos, exportados por scripts/export_ancoras.py e refeitos em 2720 × 1530 em
# assets/ancoras/hd/aNNNN_trecho.png. Cada uma entra como mais uma fonte de detalhe, igual a um keyframe:
# mesma medida, mesmos limites e mesma rampa. Antes, o alinhamento é conferido: a imagem refeita tem de
# ser o quadro NNNN com no máximo ANCHOR_MAX px de deslocamento (homografia para o quadro composto, medida
# nos cantos e no centro da área que tem assunto); acima disso a âncora é pulada, com aviso. Entre duas âncoras vizinhas o quadro
# leva as duas texturas, cada uma com o seu peso (que só cai ao se afastar) e a homografia suavizada no
# tempo, com a energia preservada: a troca de uma para a outra é uma fusão lenta, sem tremor.
# Limite conhecido: a transferência é por homografia. Onde a câmera anda rápido (a entrada do drone na
# cobertura, a subida da escada) o vizinho imediato já erra mais de 2 px, e a âncora não alcança ninguém;
# essas ficam de fora (ANCHOR_REACH) até existir uma propagação por fluxo óptico.
#
# Requer o cache de um `npm run assets` (ou de `build_frames.py --stills`): scripts/.cache/composed, up,
# anchor e still.
# Uso: python -X utf8 scripts/extend_stills.py [--plan] [--out=public] [--only=kf02,kf03]
#      --plan  só mede e mostra a tabela
#      --out   grava as séries noutra pasta (para comparar antes de publicar; não mexe em src/ nem nos AVIF)
#      --ancoras  inclui as âncoras de assets/ancoras/hd (ainda não usado na versão publicada)
import hashlib
import json
import os
import sys

import cv2
import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import build_frames as B  # noqa: E402

E_LO, E_HI = 0.8, 2.0  # px (em 1920) de erro na pior célula: peso 1 abaixo de E_LO, 0 acima de E_HI
REACH = 60  # no máximo tantos quadros para cada lado
TAIL = 3  # para de medir depois de tantos quadros seguidos acima de E_HI
SIGMA_X = 2 * B.SIGMA  # px na grade 2×: a mesma separação tom/textura da imagem de repouso
SMOOTH_K = 3  # meia janela (quadros) do ajuste quadrático das homografias
SMOOTH_MAX = 0.3  # px (em 1920): nas âncoras, o máximo que a suavização pode afastar um canto da homografia medida
PLAN = "scripts/.cache/extend.json"
ANCHOR_DIR = "assets/ancoras/hd"
ANCHOR_SIZE = (2720, 1530)
ANCHOR_MAX = 1.0  # px (em 1920): deslocamento máximo da âncora refeita em relação ao quadro
ANCHOR_CC = 0.90  # correlação mínima com o quadro depois de alinhada
ANCHOR_REACH = 4  # uma âncora que não alcança tantos vizinhos (peso ≥ 0,5) fica de fora: um quadro nítido
#                   sozinho no meio de um trecho mole piscaria no scroll
# Trechos em que o detalhe das âncoras vai por fluxo óptico (scripts/fluxo.py), não por homografia: a torre e
# a aproximação, a sala e o fim do rooftop. As âncoras refeitas desses trechos não entram aqui.
FLOW_ZONES = [(58, 184), (247, 318), (440, 493)]
SERIES = ("frames", "frames-l", "frames-m", "frames-mp")
W, H, W2, H2 = B.W, B.H, B.W2, B.H2
CORE2 = (slice(120, -120), slice(120, -120))
CORNERS = np.array([[0, 0], [W - 1, 0], [W - 1, H - 1], [0, H - 1]], np.float32)


def arg(name, default):
    return next((a.split("=", 1)[1] for a in sys.argv if a.startswith(f"--{name}=")), default)


def sequence(gen):
    """quadro do site → (trecho, vídeo, quadro da fonte) e o plano contínuo de cada quadro."""
    src, group, k = {}, {}, 0
    for s in gen["frames"]["segments"]:
        k += s["cut"]
        for i, g in enumerate(range(s["from"], s["to"] + 1)):
            src[g] = (s["name"], s["video"], s["src"][0] + i)
            group[g] = k
    return src, group


def read_gray(src, gs):
    """{g: cinza 1920} dos quadros pedidos, direto dos vídeos (com a correção das emendas)."""
    out = {}
    for v in sorted({src[g][1] for g in gs}):
        ns = {src[g][2]: g for g in gs if src[g][1] == v}
        cap = cv2.VideoCapture(B.VIDEOS[v])
        n = 0
        while n <= max(ns):
            ok, im = cap.read()
            if not ok:
                break
            if n in ns:
                out[ns[n]] = cv2.cvtColor(B.fix_junction(v, n, im), cv2.COLOR_BGR2GRAY)
            n += 1
    return out


def feature_h(a, b):
    """Homografia que leva pontos de `a` a `b`, por features (SIFT + RANSAC). Devolve (H, inliers)."""
    sift = cv2.SIFT_create(4000)
    ka, da = sift.detectAndCompute(a, None)
    kb, db = sift.detectAndCompute(b, None)
    if da is None or db is None or len(ka) < 30 or len(kb) < 30:
        return None, 0
    good = [x for x, y in cv2.BFMatcher().knnMatch(da, db, k=2) if x.distance < 0.7 * y.distance]
    if len(good) < 30:
        return None, 0
    pa = np.float32([ka[x.queryIdx].pt for x in good])
    pb = np.float32([kb[x.trainIdx].pt for x in good])
    cv2.setRNGSeed(1)
    Hm, inl = cv2.findHomography(pa, pb, cv2.RANSAC, 1.5)
    return Hm, int(inl.sum()) if inl is not None else 0


def refine(a, b, init):
    """ECC: refina a homografia que leva `a` a `b`."""
    crit = (cv2.TERM_CRITERIA_EPS | cv2.TERM_CRITERIA_COUNT, 80, 1e-7)
    try:
        # findTransformECC acha W com b(W·x) ≈ a(x)
        cc, Wm = cv2.findTransformECC(a.astype(np.float32) / 255, b.astype(np.float32) / 255, init.astype(np.float32), cv2.MOTION_HOMOGRAPHY, crit, None, 5)
    except cv2.error:
        return init, 0.0
    return Wm.astype(np.float64), float(cc)


_dis = None


def border_error(a, b, Hm):
    """Erro (px em 1920) que sobra entre `b` e `a` levada a `b` por Hm: mediana do fluxo óptico nos
    pixels de borda de cada célula de uma grade 4 × 4; devolve (pior célula, mediana geral)."""
    global _dis
    _dis = _dis or cv2.DISOpticalFlow_create(cv2.DISOPTICAL_FLOW_PRESET_MEDIUM)
    warped = cv2.warpPerspective(a, Hm, (W, H), flags=cv2.INTER_CUBIC, borderMode=cv2.BORDER_REPLICATE)
    valid = cv2.warpPerspective(np.full((H, W), 255, np.uint8), Hm, (W, H), flags=cv2.INTER_NEAREST) > 0
    fl = _dis.calc(b, warped, None)
    mag = np.hypot(fl[..., 0], fl[..., 1])
    gm = np.hypot(cv2.Sobel(b, cv2.CV_32F, 1, 0), cv2.Sobel(b, cv2.CV_32F, 0, 1))
    edge = (gm > np.percentile(gm, 85)) & valid
    edge[:20] = edge[-20:] = False
    edge[:, :20] = edge[:, -20:] = False
    cells = []
    for r in range(4):
        for c in range(4):
            sl = (slice(r * H // 4, (r + 1) * H // 4), slice(c * W // 4, (c + 1) * W // 4))
            if edge[sl].sum() > 500:
                cells.append(float(np.median(mag[sl][edge[sl]])))
    return (max(cells), float(np.median(mag[edge]))) if cells else (99.0, 99.0)


def smooth_h(hs, limit=None):
    """Suaviza no tempo uma lista de homografias (a primeira é a âncora, identidade, e não muda):
    ajuste quadrático local da trajetória de cada canto do quadro. A suavização só pode tirar o ruído do
    alinhamento, nunca mudar o movimento: o vídeo tem solavancos de verdade (um passo com o dobro do
    tamanho entre dois quadros), e uma janela que atravessa um deles espalharia o salto pelos vizinhos,
    com a textura deslizando sobre a imagem. Com `limit` (px), onde o ajuste se afasta mais que isso da
    medida vale a janela de um lado só (antes ou depois do solavanco) e, se nem assim, a própria medida.
    O limite vale para as âncoras (o estúdio tem um solavanco entre os quadros 34 e 35). Nos keyframes
    fica a janela inteira: lá o limite foi medido e deixava alguns quadros tremendo mais, não menos."""
    pts = np.array([cv2.perspectiveTransform(CORNERS[None], h)[0].ravel() for h in hs])  # (n, 8)
    out = pts.copy()
    n = len(hs)
    for i in range(1, n):
        best = None
        for a, b in ((i - SMOOTH_K, i + SMOOTH_K + 1), (i - SMOOTH_K, i + 1), (i, i + SMOOTH_K + 1)):
            a, b = max(0, a), min(n, b)
            if b - a < 4:
                continue
            fit = np.polyfit(np.arange(a, b) - i, pts[a:b], 2)[-1]
            dev = float(np.abs(fit - pts[i]).max())
            if best is None or dev < best[0]:
                best = (dev, fit)
            if limit is None or dev <= limit:
                break
        if best is not None and (limit is None or best[0] <= limit):
            out[i] = best[1]
    return [np.eye(3)] + [cv2.getPerspectiveTransform(CORNERS, out[i].reshape(4, 2).astype(np.float32)) for i in range(1, n)]


def measure(gen, sources, only=None):
    """Plano da extensão: {g: [{src, w, h (âncora → quadro, px de 1920), e}, …]} e a tabela medida.
    Um quadro ao alcance de duas fontes (duas âncoras vizinhas) leva as duas, cada uma com o seu peso."""
    src, group = sequence(gen)
    B.setup_junctions()
    count = gen["frames"]["count"]
    plan, table = {}, []
    for st in sources:
        if only and st["name"] not in only:
            continue
        g0 = st["frame"]
        for d in (-1, 1):
            gs = [g for g in (g0 + d * i for i in range(1, REACH + 1)) if 1 <= g <= count and group[g] == group[g0]]
            if not gs:
                continue
            gray = read_gray(src, [g0] + gs)
            hs, es, ws = [np.eye(3)], [], []
            over, w = 0, 1.0
            for g in gs:
                hf, inl = feature_h(gray[g0], gray[g])
                hm, cc = refine(gray[g0], gray[g], hf if hf is not None and inl > 200 else hs[-1])
                e, med = border_error(gray[g0], gray[g], hm)
                hs.append(hm)
                es.append(e)
                table.append({"kf": st["name"], "g": g, "e": round(e, 2), "med": round(med, 2), "cc": round(cc, 4)})
                over = over + 1 if e > E_HI else 0
                if over >= TAIL:
                    break
            # o vídeo tem quadros soltos que "respiram" (um pico de erro isolado): o peso sai da mediana
            # de 5 quadros, e nunca volta a subir ao se afastar do keyframe
            pad = [0.0, 0.0] + es + es[-1:] * 2
            for i, row in enumerate(table[-len(es):]):
                w = min(w, 1 - B.smoothstep((float(np.median(pad[i:i + 5])) - E_LO) / (E_HI - E_LO)))
                ws.append(w)
                row["w"] = round(w, 3)
            hs = smooth_h(hs, SMOOTH_MAX if st.get("file") else None)
            for g, hm, e, w in zip(gs, hs[1:], es, ws):
                if w > 0.02:
                    plan.setdefault(g, []).append({"src": st["name"], "w": round(w, 4), "h": [round(float(x), 9) for x in hm.ravel()], "e": round(e, 3)})
        # no próprio quadro-âncora só vale a sua fonte
        plan[g0] = [{"src": st["name"], "w": 1.0, "h": [float(x) for x in np.eye(3).ravel()], "e": 0.0}]
    return dict(sorted(plan.items())), table


def composed_gray(g):
    """O quadro g como o site o mostra antes do upscale (scripts/.cache/composed), em cinza."""
    im = cv2.imread(os.path.join(B.COMPOSED, f"{g:04d}.png"), cv2.IMREAD_GRAYSCALE)
    if im is None:
        raise SystemExit(f"quadro composto {g:04d} fora do cache: rode npm run assets")
    return im


def align_anchor(im, gray):
    """Alinhamento de uma âncora refeita (BGR, 2720) com o quadro do filme (cinza, 1920): devolve
    (homografia da âncora para o quadro em px de 1920, maior deslocamento, correlação).
    A referência é o quadro composto, que é o que o site mostra e de onde a âncora foi exportada: no
    estúdio ele não é o quadro do vídeo (o fundo vira o gesso liso), e contra o vídeo a correlação cai e
    a homografia se ajusta ao fundo. O deslocamento é medido nos cantos e no centro da área que tem
    assunto (bordas fortes): onde só há fundo liso a homografia não tem como ser medida, e não importa."""
    small = cv2.cvtColor(cv2.resize(im, (W, H), interpolation=cv2.INTER_AREA), cv2.COLOR_BGR2GRAY)
    gm = np.hypot(cv2.Sobel(small, cv2.CV_32F, 1, 0), cv2.Sobel(small, cv2.CV_32F, 0, 1))
    ys, xs = np.where(gm > np.percentile(gm, 97))
    x0, x1, y0, y1 = (float(np.percentile(v, q)) for v in (xs, ys) for q in (2, 98))
    pts = np.float32([[x0, y0], [x1, y0], [x1, y1], [x0, y1], [(x0 + x1) / 2, (y0 + y1) / 2]])[None]
    hf, inl = feature_h(small, gray)
    hm, cc = refine(small, gray, hf if hf is not None and inl > 200 else np.eye(3))
    return hm, float(np.abs(cv2.perspectiveTransform(pts, hm) - pts).reshape(-1, 2).max()), cc


def hd_anchors(gen):
    """Âncoras refeitas em assets/ancoras/hd que passam na conferência de alinhamento:
    [{name, frame, file, a}], com `a` = homografia (px de 1920) da âncora para o quadro.
    As que já têm outro papel (imagem de repouso ou imagem fixa de um capítulo, scripts/build_ancoras.py)
    não entram como fonte de detalhe."""
    import re
    src, _ = sequence(gen)
    files = sorted(f for f in os.listdir(ANCHOR_DIR) if re.fullmatch(r"a\d{4}_\w+\.png", f)) if os.path.isdir(ANCHOR_DIR) else []
    out = []
    taken = {st["frame"] for st in gen["stills"] + gen.get("fixed", [])}
    files = [f for f in files if int(f[1:5]) not in taken and not any(a <= int(f[1:5]) <= b for a, b in FLOW_ZONES)]
    for f in files:
        g, path = int(f[1:5]), os.path.join(ANCHOR_DIR, f)
        im = cv2.imread(path)
        if g not in src or im is None:
            print(f"  âncora {f}: pulada (quadro fora do filme ou arquivo ilegível)")
            continue
        if (im.shape[1], im.shape[0]) != ANCHOR_SIZE:
            print(f"  âncora {f}: pulada ({im.shape[1]}×{im.shape[0]}, esperado {ANCHOR_SIZE[0]}×{ANCHOR_SIZE[1]})")
            continue
        hm, d, cc = align_anchor(im, composed_gray(g))
        if d > ANCHOR_MAX or cc < ANCHOR_CC:
            print(f"  âncora {f}: pulada (deslocamento {d:.2f} px, correlação {cc:.3f}; limites {ANCHOR_MAX} px e {ANCHOR_CC})")
            continue
        print(f"  âncora {f}: ok (deslocamento {d:.2f} px, correlação {cc:.3f})")
        out.append({"name": f[:-4], "frame": g, "file": path.replace("\\", "/"), "a": [round(float(x), 9) for x in hm.ravel()]})
    return out


def scale(s):
    """1920 → grade s× (centros dos pixels alinhados, como o cv2.resize)."""
    return np.array([[s, 0, (s - 1) / 2], [0, s, (s - 1) / 2], [0, 0, 1]], np.float64)


class Extender:
    """Aplica o plano à saída final de um quadro (3840 × 2160, uint8).
    sources: {nome: {file, a}}: a imagem de cada fonte e, se ela não estiver no referencial do
    quadro-âncora, a homografia `a` (px de 1920) que a leva a ele. Sem entrada, a fonte é a imagem de
    repouso do cache (que já nasce no referencial do quadro-âncora)."""

    def __init__(self, plan=None, sources=None):
        if plan is None:
            saved = json.load(open(PLAN, encoding="utf-8")) if os.path.exists(PLAN) else {"plan": {}}
            plan = {int(g): p for g, p in saved["plan"].items()}
            sources = saved.get("sources")
        self.plan = plan
        self.sources = sources or {}
        self.cache = {}  # nome → (largura, textura fina float32); no máximo 3 na memória

    def __contains__(self, g):
        return g in self.plan

    def texture(self, name):
        if name not in self.cache:
            path = self.sources.get(name, {}).get("file") or os.path.join(B.STILL_CACHE, name + ".png")
            im = cv2.imread(path)
            if im is None:
                raise SystemExit(f"{path} não encontrado (imagem de repouso: rode build_frames.py --stills)")
            im = im.astype(np.float32)
            # a separação é feita na escala da própria imagem (antes de levar ao quadro)
            k = im.shape[1] / W2
            while len(self.cache) >= 3:
                self.cache.pop(next(iter(self.cache)))
            self.cache[name] = (im.shape[:2], im - B.lowpass(im, SIGMA_X * k))
        return self.cache[name]

    def detail(self, src, h):
        """Textura fina da fonte `src` levada a um quadro pela homografia h (px de 1920), na grade 2×, e
        a máscara (0–1) de onde ela existe."""
        (sh, sw), hp_s = self.texture(src)
        a = self.sources.get(src, {}).get("a")
        hm = np.array(h, np.float64).reshape(3, 3) @ (np.array(a, np.float64).reshape(3, 3) if a else np.eye(3))
        M = scale(2) @ hm @ np.linalg.inv(scale(sw / W))
        hp = cv2.warpPerspective(hp_s, M, (W2, H2), flags=cv2.INTER_LANCZOS4, borderMode=cv2.BORDER_REFLECT)
        v = cv2.warpPerspective(np.ones((sh, sw), np.float32), M, (W2, H2), flags=cv2.INTER_LINEAR, borderMode=cv2.BORDER_CONSTANT, borderValue=0)
        return hp, cv2.GaussianBlur(cv2.erode(v, np.ones((33, 33), np.uint8)), (0, 0), 12)

    def apply(self, g, out, mask=None):
        """out: saída do quadro g (BGR uint8, 3840). mask: máscara da maquete (0–1, 3840) no estúdio,
        para o fundo continuar o gesso exato."""
        parts = self.plan.get(g)
        if not parts:
            return out
        f = out.astype(np.float32)
        hp_o = f - B.lowpass(f, SIGMA_X)
        e_o = float(hp_o[CORE2].std())
        wsum = sum(p["w"] for p in parts)
        t = 1 - float(np.prod([1 - p["w"] for p in parts]))  # peso total das fontes
        mix = (1 - t) * hp_o
        target = (1 - t) * e_o
        valid = None
        for p in parts:
            (sh, sw), hp_s = self.texture(p["src"])
            a = self.sources.get(p["src"], {}).get("a")
            hm = np.array(p["h"], np.float64).reshape(3, 3) @ (np.array(a, np.float64).reshape(3, 3) if a else np.eye(3))
            M = scale(2) @ hm @ np.linalg.inv(scale(sw / W))
            hp = cv2.warpPerspective(hp_s, M, (W2, H2), flags=cv2.INTER_LANCZOS4, borderMode=cv2.BORDER_REFLECT)
            # onde a câmera saiu da imagem não há textura dela: fica o quadro
            v = cv2.warpPerspective(np.ones((sh, sw), np.float32), M, (W2, H2), flags=cv2.INTER_LINEAR, borderMode=cv2.BORDER_CONSTANT, borderValue=0)
            v = cv2.GaussianBlur(cv2.erode(v, np.ones((33, 33), np.uint8)), (0, 0), 12)
            valid = v if valid is None else np.minimum(valid, v)
            share = t * p["w"] / wsum
            mix += share * hp
            target += share * float(hp[CORE2].std())
        if t < 1 or len(parts) > 1:
            # mistura que preserva a energia (texturas pouco correlacionadas somadas perdem detalhe)
            mix *= target / max(1e-6, float(mix[CORE2].std()))
        f = f + valid[..., None] * (mix - hp_o)
        if mask is not None:
            f = mask * f + (1 - mask) * B.GESSO[::-1]
        return np.clip(f + 0.5, 0, 255).astype(np.uint8)


def write_series(out, g, crop_x, out_dir):
    """As quatro séries de um quadro, como o build_frames. Devolve os caminhos gravados."""
    p = f"{g:04d}.webp"
    jobs = [("frames", cv2.resize(out, (W, H), interpolation=cv2.INTER_AREA), 82),
            ("frames-l", cv2.resize(out, (2560, 1440), interpolation=cv2.INTER_AREA), 80),
            ("frames-m", cv2.resize(out, (1280, 720), interpolation=cv2.INTER_AREA), 74)]
    if g % 2 == 1:
        x0 = 2 * crop_x[g - 1]
        jobs.append(("frames-mp", cv2.resize(out[:, x0:x0 + 2 * B.PORTRAIT_W], B.PORTRAIT_OUT, interpolation=cv2.INTER_AREA), 80))
    paths = []
    for d, img, q in jobs:
        path = os.path.join(out_dir, d, p)
        tmp = path + ".tmp"
        open(tmp, "wb").write(cv2.imencode(".webp", img, [cv2.IMWRITE_WEBP_QUALITY, q])[1].tobytes())
        os.replace(tmp, path)
        paths.append(path)
    return paths


def base_outputs(chain, last):
    """Saída final de cada quadro de um plano contínuo, antes da extensão, refeita a partir do cache
    (tom do quadro composto + detalhe do upscale + estabilização + gesso no estúdio). Gera
    (g, saída uint8 3840, máscara da maquete ou None), em ordem, até `last`."""
    import build_avif as A
    src = {}
    for s in chain["segs"]:
        for k, g in enumerate(range(s["from"], s["to"] + 1)):
            src[g] = (s["name"], s["src"][0] + k)
    studio = [src[g][1] for g in chain["g"] if src[g][0] == "studio" and g <= last]
    masks = A.studio_masks(studio) if studio else {}
    stab = B.Stabilizer()
    for g in chain["g"]:
        if g > last:
            break
        comp = cv2.imread(os.path.join(B.COMPOSED, f"{g:04d}.png"))
        if comp is None:
            raise SystemExit(f"quadro composto {g:04d} fora do cache: rode npm run assets")
        key = hashlib.sha1(B.UP_MODEL.encode() + comp.tobytes()).hexdigest()[:20]
        up = cv2.imread(os.path.join(B.UP_CACHE, key + ".png"))
        if up is None:
            raise SystemExit(f"upscale do quadro {g:04d} fora do cache: rode npm run assets")
        base = cv2.resize(comp, (W2, H2), interpolation=cv2.INTER_CUBIC).astype(np.float32)
        up = B.lowpass(base, B.TONE_SIGMA) + up.astype(np.float32) - B.lowpass(up.astype(np.float32), B.TONE_SIGMA)
        f = stab(comp, up)
        m = None
        if src[g][0] == "studio":
            m = cv2.resize(masks[src[g][1]], (W2, H2), interpolation=cv2.INTER_LINEAR)[..., None]
            f = m * f + (1 - m) * B.GESSO[::-1]
        yield g, np.clip(f + 0.5, 0, 255).astype(np.uint8), m


def ranges(gs):
    out = []
    for g in sorted(gs):
        if out and g == out[-1][1] + 1:
            out[-1][1] = g
        else:
            out.append([g, g])
    return out


def main():
    import build_avif as A
    gen = json.load(open(B.GEN, encoding="utf-8"))
    only = set(arg("only", "").split(",")) - {""}
    out_dir = arg("out", "public")
    # as âncoras que são só imagem de repouso (rest) não têm alcance: não estendem nada
    sources = [{"name": st["name"], "frame": st["frame"]} for st in gen["stills"] if not st.get("rest")]
    extra = hd_anchors(gen) if "--ancoras" in sys.argv else []
    files = {a["name"]: {"file": a["file"], "a": a["a"]} for a in extra}
    plan, table = measure(gen, sources + extra, only)
    weight = lambda g, name: next((p["w"] for p in plan.get(g, []) if p["src"] == name), 0.0)
    for a in extra:
        reach = sum(1 for g in plan if g != a["frame"] and weight(g, a["name"]) >= 0.5)
        if reach < ANCHOR_REACH:
            print(f"  âncora {a['name']}: fora (a homografia só alcança {reach} vizinhos; a câmera anda rápido demais aqui)")
            for g in list(plan):
                plan[g] = [p for p in plan[g] if p["src"] != a["name"]]
                if not plan[g]:
                    del plan[g]
            del files[a["name"]]
    print(f"limites: peso 1 até {E_LO} px, 0 a partir de {E_HI} px (pior célula, em 1920)")
    for st in sources + [a for a in extra if a["name"] in files]:
        rows = [r for r in table if r["kf"] == st["name"]]
        mine = sorted(g for g in plan if weight(g, st["name"]) > 0)
        if not rows:
            continue
        full = [g for g in mine if weight(g, st["name"]) >= 0.999]
        print(f"{st['name']} (quadro {st['frame']}): estende {ranges(mine)}, peso 1 em {ranges(full)}")
        print("   " + " ".join(f"{r['g']}:{r['e']:.2f}/{r['w']:.2f}" for r in sorted(rows, key=lambda r: r["g"])))
    os.makedirs(os.path.dirname(PLAN), exist_ok=True)
    if out_dir != "public":  # o plano medido vai junto das séries de teste (scripts/prancha_extensao.py --plano)
        os.makedirs(out_dir, exist_ok=True)
        json.dump({"limits": [E_LO, E_HI], "plan": plan, "sources": files, "table": table}, open(os.path.join(out_dir, "extend.json"), "w", encoding="utf-8"))
    if "--plan" in sys.argv:
        return
    crop_x = [round(x * W / 1280) for x in gen["portrait"]["x"]]
    for d in SERIES:
        os.makedirs(os.path.join(out_dir, d), exist_ok=True)
    ext = Extender(plan, files)
    # os quadros que o scripts/fluxo.py regrava depois não servem para conferir o cache
    fp = "scripts/.cache/fluxo.json"
    flowed = {int(g) for g in json.load(open(fp, encoding="utf-8"))["frames"]} if os.path.exists(fp) else set()
    done = 0
    for chain in A.chains(gen):
        mine = [g for g in chain["g"] if g in plan]
        if not mine:
            continue
        # o cache ainda gera o quadro publicado? conferido num quadro do plano que a extensão não toca
        probe = next((g for g in chain["g"] if g not in plan and g not in flowed and g < max(mine)), None)
        for g, out, m in base_outputs(chain, max(mine)):
            if g == probe:
                pub = open(os.path.join("public", "frames", f"{g:04d}.webp"), "rb").read()
                if cv2.imencode(".webp", cv2.resize(out, (W, H), interpolation=cv2.INTER_AREA), [cv2.IMWRITE_WEBP_QUALITY, 82])[1].tobytes() != pub:
                    raise SystemExit(f"o cache não reproduz public/frames/{g:04d}.webp (rode npm run assets)")
            if g not in plan:
                continue
            for path in write_series(ext.apply(g, out, m), g, crop_x, out_dir):
                avif = path[:-5] + ".avif"
                if out_dir == "public" and os.path.exists(avif):
                    os.remove(avif)  # o build_avif refaz só os que faltam
            done += 1
            if done % 10 == 0:
                print(f"  {done}/{len(plan)} quadros", flush=True)
    if out_dir == "public" and not only:
        blob = json.dumps(plan, sort_keys=True).encode()
        for name in sorted({p["src"] for parts in plan.values() for p in parts}):
            blob += open(files.get(name, {}).get("file") or os.path.join(B.STILL_CACHE, name + ".png"), "rb").read()
        v = hashlib.sha1(blob).hexdigest()[:8]
        json.dump({"v": v, "limits": [E_LO, E_HI], "plan": plan, "sources": files, "table": table}, open(PLAN, "w", encoding="utf-8"))
        gen["extend"] = {"v": v, "ranges": ranges(plan)}
        json.dump(gen, open(B.GEN, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
        print(f"{PLAN} e {B.GEN}: versão {v}, quadros {ranges(plan)}")
    print(f"ok: {done} quadros estendidos em {out_dir}")


if __name__ == "__main__":
    main()
