# Etapa 2: imagens e vídeos dos ambientes e dos pontos de vista da torre.
#   public/ambientes/<nome>[-l|-m].{avif,webp}   fotos dos ambientes: 2720 px, a versão ampliada em 4080 (-l,
#                                                mesmo upscale das imagens de repouso) e 1920 (-m)
#   public/vistas/<nome>[-l|-m].{avif,webp}      pontos de vista da torre (aérea e rua), nas mesmas séries
#   public/vistas/noite[-apagada][-p].{avif,webp} a torre na hora azul, ALINHADA ao keyframe 02 (mesma escala e
#                                                posição das lajes, para o crossfade e as faixas dos andares
#                                                valerem nas duas), com as janelas acesas e apagadas; -p é o
#                                                recorte em pé, na mesma janela do keyframe 02
#   public/ambientes/v/<de>-<para>-<1080|720>.{mp4,webm}  passagens entre ambientes (H.264 e AV1), nos dois
#                                                sentidos (a volta é o mesmo trecho codificado de trás para a
#                                                frente: tocar um arquivo é mais liso que buscar para trás)
#   src/ambientes.json                           mapa de tudo isso (séries, quadros, instante do corte)
#
# Por que vídeo e não sequência de quadros: aqui a passagem toca no tempo (não segue o scroll), então a
# compressão entre quadros vale: ~170 quadros em 1080p pesam de 1 a 2 MB em AV1, contra ~10 MB na melhor
# série de imagens (AVIF) com a mesma nitidez.
#
# Cortes: os trechos em que o vídeo funde duas imagens não entram no arquivo. A emenda fica no meio do
# vídeo e o site passa o montante (a coluna de bronze) por cima dela, no instante `cut` do mapa.
# Conferido quadro a quadro (pranchas em out/):
#   sala_cozinha 86–102  a sala se dissolve na cozinha (limpo até o 85 e a partir do 103)
#   suite_banho  52–58   a parede se desfaz numa porta (limpo até o 51 e a partir do 59)
#   sala_terraco         sem fusão
# Uso: python -X utf8 scripts/build_ambientes.py [--fotos] [--noite] [--videos] [--verify]
import json
import os
import subprocess
import sys

import cv2
import numpy as np
from PIL import Image

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import build_frames as B  # noqa: E402

AVIF_Q, WEBP_Q = 65, 84
OUT_A, OUT_V, OUT_C = "public/ambientes", "public/vistas", "public/ambientes/v"
MANIFEST = "src/ambientes.json"
PHOTOS = {
    "sala": "assets/keyframes/03_interior_cobertura.jpg",
    "cozinha": "assets/ambientes/cozinha.jpg",
    "suite": "assets/ambientes/suite.jpg",
    "banho": "assets/ambientes/banho.jpg",
    "terraco": "assets/ambientes/terraco.jpg",
}
VIEWS = {"aerea": "assets/ambientes/torre_aerea.jpg", "rua": "assets/ambientes/torre_baixo.jpg"}
NIGHT = "assets/ambientes/torre_noite.jpg"
DUSK = "assets/keyframes/02_torre_entardecer.jpg"
# (de, para, arquivo, último quadro que entra)
CLIPS = [
    ("sala", "terraco", "assets/video/amb_sala_terraco_1080p.mp4", 191),
    ("sala", "cozinha", "assets/video/amb_sala_cozinha_1080p.mp4", 163),
    ("suite", "banho", "assets/video/amb_suite_banho_1080p.mp4", 163),
]
# Trechos com fusão (índices do vídeo, 0-based, inclusivos): nunca entram
GHOSTS_AMB = {"sala-cozinha": [(86, 102)], "suite-banho": [(52, 58)], "sala-terraco": []}
FPS = 24
SIZES = {"1080": (1920, 1080), "720": (1280, 720)}


def read(path):
    return cv2.imdecode(np.fromfile(path, np.uint8), cv2.IMREAD_COLOR)


def save(path, bgr):
    """Grava <path>.avif e <path>.webp."""
    u8 = np.clip(bgr + 0.5, 0, 255).astype(np.uint8) if bgr.dtype != np.uint8 else bgr
    tmp = path + ".avif.tmp"
    Image.fromarray(cv2.cvtColor(u8, cv2.COLOR_BGR2RGB)).save(tmp, "AVIF", quality=AVIF_Q, speed=4, max_threads=4)
    os.replace(tmp, path + ".avif")
    B.webp(path + ".webp", u8, WEBP_Q)
    return {e: round(os.path.getsize(f"{path}.{e}") / 1024) for e in ("avif", "webp")}


def series(img, name, out):
    """As três séries de uma imagem de 2720 px: -l (4080, upscale com cache), base e -m (1920)."""
    big = B.upscale_still(img, f"amb-{name}")
    kb = {
        "l": save(os.path.join(out, name + "-l"), big),
        "d": save(os.path.join(out, name), img),
        "m": save(os.path.join(out, name + "-m"), cv2.resize(img, (1920, 1080), interpolation=cv2.INTER_AREA)),
    }
    print(f"  {name}: " + " · ".join(f"{k} {v['avif']}/{v['webp']} KB" for k, v in kb.items()))
    return {"base": f"/{out.split('/', 1)[1]}/{name}", "w": {"l": big.shape[1], "d": img.shape[1], "m": 1920}}


def edges(gray):
    g = cv2.GaussianBlur(gray.astype(np.float32), (0, 0), 2)
    return np.abs(cv2.Sobel(g, cv2.CV_32F, 0, 1)), np.abs(cv2.Sobel(g, cv2.CV_32F, 1, 0))


def align_night(dusk, night):
    """Similaridade (escala + translação) que leva a torre da hora azul para cima da torre do keyframe 02.
    As duas imagens têm a mesma torre em enquadramentos diferentes: mede-se pelas lajes (bordas
    horizontais) e pelas quinas (bordas verticais), dentro da caixa da torre no keyframe 02."""
    k = 0.25  # busca em 1/4 da resolução
    small = lambda im: cv2.resize(cv2.cvtColor(im, cv2.COLOR_BGR2GRAY), None, fx=k, fy=k, interpolation=cv2.INTER_AREA)
    a, b = small(dusk), small(night)
    ah, av = edges(a)
    box = (slice(int(120 * k), int(1500 * k)), slice(int(1150 * k), int(2050 * k)))
    best = (-1, 1.0, 0, 0)
    for s in np.arange(1.05, 1.13, 0.005):
        bs = cv2.resize(b, None, fx=s, fy=s, interpolation=cv2.INTER_LINEAR)
        bh, bv = edges(bs)
        for tx in range(-10, 60, 2):
            for ty in range(-40, 10, 1):
                M = np.float32([[1, 0, tx], [0, 1, ty]])
                wh = cv2.warpAffine(bh, M, (a.shape[1], a.shape[0]))[box]
                wv = cv2.warpAffine(bv, M, (a.shape[1], a.shape[0]))[box]
                c = float((wh * ah[box]).sum() / (np.linalg.norm(wh) * np.linalg.norm(ah[box]) + 1e-6)
                          + (wv * av[box]).sum() / (np.linalg.norm(wv) * np.linalg.norm(av[box]) + 1e-6))
                if c > best[0]:
                    best = (c, s, tx / k, ty / k)
    c, s, tx, ty = best
    print(f"  noite → keyframe 02: escala {s:.3f}, dx {tx:.0f}, dy {ty:.0f} (correlação {c:.3f})")
    return np.float32([[s, 0, tx], [0, s, ty]])


def refine_rows(dusk, night, M):
    """Ajuste fino só na vertical: as câmeras das duas imagens não são a mesma e o passo das lajes sai
    um pouco diferente. Compara o perfil de bordas horizontais no miolo da torre e corrige escala e
    deslocamento em y, para as faixas dos andares valerem nas duas luzes."""
    h, w = dusk.shape[:2]
    k = w / 1280
    cur = cv2.warpAffine(night, M, (w, h), flags=cv2.INTER_LINEAR, borderMode=cv2.BORDER_REFLECT)

    def prof(im):
        g = cv2.GaussianBlur(cv2.cvtColor(im, cv2.COLOR_BGR2GRAY).astype(np.float32), (0, 0), 2)
        return np.abs(cv2.Sobel(g, cv2.CV_32F, 0, 1))[:, int(637 * k):int(848 * k)].mean(1)

    pa, pb = prof(dusk), prof(cur)
    idx = np.arange(int(60 * k), int(715 * k))
    a = pa[idx]
    a = (a - a.mean()) / a.std()
    best = (-9.0, 1.0, 0.0)
    for sy in np.arange(0.95, 1.08, 0.002):
        for ty in np.arange(-80, 80, 1.0):
            b = np.interp((idx - ty) / sy, np.arange(len(pb)), pb)
            c = float((a * (b - b.mean()) / (b.std() + 1e-6)).mean())
            if c > best[0]:
                best = (c, sy, ty)
    c, sy, ty = best
    print(f"  ajuste vertical: escala {sy:.3f}, dy {ty:.0f} (correlação {c:.2f})")
    out = M.copy()
    out[1] = [0, M[1, 1] * sy, M[1, 2] * sy + ty]
    return out


def lights_off(night):
    """A mesma imagem com as janelas apagadas: onde a luz é quente e forte (interiores acesos), o brilho
    cai para o tom do vidro escuro; a máscara é suavizada para não deixar contorno."""
    f = night.astype(np.float32)
    b, g, r = f[..., 0], f[..., 1], f[..., 2]
    v = f.max(2)
    warm = np.clip((r - b) / 90.0, 0, 1) * np.clip((v - 95) / 70.0, 0, 1)
    m = cv2.GaussianBlur(warm, (0, 0), 2.5)[..., None]
    gray = cv2.cvtColor(night, cv2.COLOR_BGR2GRAY).astype(np.float32)[..., None]
    dark = gray * 0.26 * np.float32([1.25, 1.02, 0.86]) + np.float32([26, 17, 12])  # vidro na hora azul
    return f * (1 - m) + dark * m


def photos():
    for d in (OUT_A, OUT_V):
        os.makedirs(d, exist_ok=True)
    man = {"photos": {}, "views": {}}
    print("fotos dos ambientes")
    for name, path in PHOTOS.items():
        man["photos"][name] = series(read(path), name, OUT_A)
    print("pontos de vista")
    for name, path in VIEWS.items():
        man["views"][name] = series(read(path), name, OUT_V)
    man.update(night_views())
    return man


def night_views():
    man = {}
    dusk, night = read(DUSK), read(NIGHT)
    M = refine_rows(dusk, night, align_night(dusk, night))
    h, w = dusk.shape[:2]
    on = cv2.warpAffine(night, M, (w, h), flags=cv2.INTER_LANCZOS4, borderMode=cv2.BORDER_REFLECT)
    off = lights_off(on)
    gen = json.load(open(B.GEN, encoding="utf-8"))
    kf02 = next(s for s in gen["stills"] if s["name"] == "kf02")
    px = round(kf02["portrait"]["x"] / 1280 * w)
    pw = round(kf02["portrait"]["w"] / 1280 * w)
    for name, img in (("noite", on), ("noite-apagada", off)):
        kb = save(os.path.join(OUT_V, name), img)
        # em pé: a mesma janela do keyframe 02, na escala da versão ampliada
        big = np.clip(B.upscale_still(np.clip(img + 0.5, 0, 255).astype(np.uint8), f"amb-{name}") + 0.5, 0, 255).astype(np.uint8)
        kl = big.shape[1] / w
        kp = save(os.path.join(OUT_V, name + "-p"), big[:, round(px * kl):round((px + pw) * kl)])
        print(f"  {name}: {kb['avif']}/{kb['webp']} KB · em pé {kp['avif']}/{kp['webp']} KB")
    man["night"] = {"on": "/vistas/noite", "off": "/vistas/noite-apagada", "align": [round(float(v), 4) for v in (M[0, 0], M[1, 1], M[0, 2], M[1, 2])]}
    return man


def clip_frames(path, key, last):
    cap = cv2.VideoCapture(path)
    keep, n = [], 0
    while True:
        ok, f = cap.read()
        if not ok or n > last:
            break
        if not any(a <= n <= b for a, b in GHOSTS_AMB[key]):
            keep.append((n, f))
        n += 1
    return keep


def encode(frames, path, size, codec):
    w, h = size
    common = ["ffmpeg", "-y", "-loglevel", "error", "-f", "rawvideo", "-pix_fmt", "bgr24", "-s", "1920x1080", "-r", str(FPS), "-i", "-",
              "-vf", f"scale={w}:{h}:flags=lanczos,format=yuv420p", "-an", "-color_primaries", "bt709", "-color_trc", "bt709", "-colorspace", "bt709"]
    if codec == "mp4":
        args = ["-c:v", "libx264", "-preset", "slow", "-crf", "27" if h == 1080 else "28", "-profile:v", "high", "-g", "48", "-movflags", "+faststart"]
    else:
        args = ["-c:v", "libsvtav1", "-preset", "4", "-crf", "43" if h == 1080 else "45", "-g", "48", "-svtav1-params", "tune=0"]
    p = subprocess.Popen(common + args + [path], stdin=subprocess.PIPE, stderr=subprocess.DEVNULL)
    for f in frames:
        p.stdin.write(f.tobytes())
    p.stdin.close()
    if p.wait():
        raise SystemExit(f"ffmpeg falhou em {path}")
    return os.path.getsize(path) / 1e6


def videos():
    os.makedirs(OUT_C, exist_ok=True)
    clips = {}
    for a, b, path, last in CLIPS:
        key = f"{a}-{b}"
        keep = clip_frames(path, key, last)
        idx = [n for n, _ in keep]
        cut = next((i for i in range(1, len(idx)) if idx[i] != idx[i - 1] + 1), None)
        for fwd in (True, False):
            name = key if fwd else f"{b}-{a}"
            fr = [f for _, f in (keep if fwd else keep[::-1])]
            c = None if cut is None else (cut if fwd else len(fr) - cut)
            mb = {f"{s}.{c2}": encode(fr, os.path.join(OUT_C, f"{name}-{s}.{c2}"), SIZES[s], c2) for s in SIZES for c2 in ("mp4", "webm")}
            # `cut`: instante (s) do primeiro quadro depois da emenda
            clips[name] = {"file": f"/ambientes/v/{name}", "frames": len(fr), "fps": FPS, "cut": None if c is None else round(c / FPS, 4),
                           "src": key, "reverse": not fwd}
            print(f"  {name}: {len(fr)} quadros" + (f", emenda no quadro {c}" if c else "") + " · " + " · ".join(f"{k} {v:.2f} MB" for k, v in mb.items()))
    return clips


def verify():
    """Cada quadro de cada arquivo publicado tem de ser o quadro esperado da fonte, nunca um de fusão."""
    man = json.load(open(MANIFEST, encoding="utf-8"))
    small = lambda f: cv2.resize(cv2.cvtColor(f, cv2.COLOR_BGR2GRAY), (320, 180), interpolation=cv2.INTER_AREA).astype(np.float32)
    bad = 0
    for a, b, path, last in CLIPS:
        key = f"{a}-{b}"
        cap = cv2.VideoCapture(path)
        srcs = []
        while True:
            ok, f = cap.read()
            if not ok:
                break
            srcs.append(small(f))
        ghost = [n for n in range(len(srcs)) if any(x <= n <= y for x, y in GHOSTS_AMB[key])]
        kept = [n for n in range(last + 1) if n not in ghost]
        for name in (key, f"{b}-{a}"):
            exp = kept if name == key else kept[::-1]
            for s in SIZES:
                for ext in ("mp4", "webm"):
                    file = f"public{man['clips'][name]['file']}-{s}.{ext}"
                    cap = cv2.VideoCapture(file)
                    k = 0
                    while True:
                        ok, f = cap.read()
                        if not ok:
                            break
                        g = small(f)
                        d_ok = float(np.abs(g - srcs[exp[k]]).mean()) if k < len(exp) else 1e9
                        d_ghost = min((float(np.abs(g - srcs[n]).mean()) for n in ghost), default=1e9)
                        if d_ok > 6 or d_ghost < d_ok:
                            bad += 1
                            if bad < 10:
                                print(f"  ✖ {file} quadro {k}: esperado {exp[k] if k < len(exp) else '-'} (dif {d_ok:.1f}), fusão mais próxima {d_ghost:.1f}")
                        k += 1
                    if k != len(exp):
                        bad += 1
                        print(f"  ✖ {file}: {k} quadros, esperados {len(exp)}")
            print(f"  {name}: {len(exp)} quadros conferidos em {len(SIZES) * 2} arquivos")
    print("FALHOU" if bad else "OK: nenhum quadro de fusão nos vídeos publicados")
    sys.exit(1 if bad else 0)


def main():
    if "--verify" in sys.argv:
        verify()
    only = [a for a in sys.argv[1:] if a in ("--fotos", "--videos")]
    man = json.load(open(MANIFEST, encoding="utf-8")) if os.path.exists(MANIFEST) else {}
    if (not only and "--noite" not in sys.argv) or "--fotos" in only:
        man.update(photos())
    if "--noite" in sys.argv:
        man.update(night_views())
    if (not only and "--noite" not in sys.argv) or "--videos" in only:
        print("passagens entre ambientes")
        man["clips"] = videos()
    json.dump(man, open(MANIFEST, "w", encoding="utf-8"), ensure_ascii=False, indent=1)


if __name__ == "__main__":
    main()
