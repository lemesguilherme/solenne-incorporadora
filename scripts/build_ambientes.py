# Etapa 2: imagens e vídeos dos ambientes e dos pontos de vista da torre.
#   public/ambientes/<nome>[-l|-m].{avif,webp}   fotos dos ambientes: 2720 px, a versão ampliada em 4080 (-l,
#                                                mesmo upscale das imagens de repouso) e 1920 (-m)
#   public/vistas/<nome>[-l|-m].{avif,webp}      pontos de vista da torre (aérea e rua), nas mesmas séries
#   public/vistas/torre[-apagada|-noite][-l|-m|-p]  a torre inteira, de frente: entardecer, hora azul com as
#                                                janelas apagadas e hora azul acesa (a mesma tomada, conferida
#                                                aqui); -p é o recorte em pé, 4:5, centrado na torre
#   public/vistas/andar-<baixa|media|alta>[-l|-m]  a vista de cada faixa de andares
#   public/ambientes/v/<de>-<para>-<1080|720>.{mp4,webm}  passagens entre ambientes (H.264 e AV1), nos dois
#                                                sentidos (a volta é o mesmo trecho codificado de trás para a
#                                                frente: tocar um arquivo é mais liso que buscar para trás)
# Todo arquivo publicado leva um hash do conteúdo no nome (torre.3fa9c1d2-l.avif): os manifests guardam o
# nome com o hash, e as pastas são servidas com cache de 1 ano.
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
# Uso: python -X utf8 scripts/build_ambientes.py [--fotos] [--torre] [--videos] [--verify] [--stamp]
import glob
import hashlib
import json
import os
import re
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
TOWER_DAY, TOWER_NIGHT = "assets/ambientes/torre_inteira.jpg", "assets/ambientes/torre_inteira_noite.jpg"
TOWER_TALL = (352, 576)  # recorte em pé (x, largura) em px do quadro lógico de 1280: 4:5, centrado na torre
FLOOR_VIEWS = {"baixa": "assets/ambientes/vista_baixa.jpg", "media": "assets/ambientes/vista_media.jpg", "alta": "assets/ambientes/vista_alta.jpg"}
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


IMG_SFX = [k + e for k in ("", "-l", "-m", "-p") for e in (".avif", ".webp")]
CLIP_SFX = [f"-{s}.{e}" for s in ("1080", "720") for e in ("mp4", "webm")]
STAMPED = re.compile(r"\.[0-9a-f]{8}$")


def stamp(base, suffixes=IMG_SFX):
    """Põe um hash do conteúdo no nome de um grupo de arquivos: public/vistas/torre{,-l,-m,-p}.{avif,webp}
    vira torre.<hash>{…}. O hash é do conjunto, então qualquer arquivo que mude troca o nome de todos, e
    o site pode servir a pasta com cache de 1 ano. Devolve a base nova; as versões antigas saem."""
    files = [(s, base + s) for s in suffixes if os.path.exists(base + s)]
    assert files, f"nada para carimbar em {base}"
    h = hashlib.sha256()
    for s, f in files:
        h.update(s.encode())
        h.update(open(f, "rb").read())
    new = f"{base}.{h.hexdigest()[:8]}"
    for old in glob.glob(glob.escape(base) + ".*"):
        tail = old[len(base):]  # .<hash><sufixo>
        if re.match(r"\.[0-9a-f]{8}(-|\.)", tail) and tail[9:] in suffixes:
            os.remove(old)
    for s, f in files:
        os.replace(f, new + s)
    return new


def url(path):
    return "/" + path.replace("\\", "/").split("/", 1)[1]  # public/vistas/x → /vistas/x


def series(img, name, out):
    """As três séries de uma imagem de 2720 px: -l (4080, upscale com cache), base e -m (1920)."""
    big = B.upscale_still(img, f"amb-{name}")
    kb = {
        "l": save(os.path.join(out, name + "-l"), big),
        "d": save(os.path.join(out, name), img),
        "m": save(os.path.join(out, name + "-m"), cv2.resize(img, (1920, 1080), interpolation=cv2.INTER_AREA)),
    }
    print(f"  {name}: " + " · ".join(f"{k} {v['avif']}/{v['webp']} KB" for k, v in kb.items()))
    return {"base": url(stamp(os.path.join(out, name))), "w": {"l": big.shape[1], "d": img.shape[1], "m": 1920}}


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
    man.update(tower())
    return man


def tower():
    """A torre inteira, de frente, no entardecer e na hora azul: as duas fotos são a mesma tomada (o
    deslocamento entre elas é conferido aqui), então a troca de luz é um crossfade direto. A versão de
    janelas apagadas é o tempo do meio: primeiro o céu escurece, depois as janelas acendem."""
    day, night = read(TOWER_DAY), read(TOWER_NIGHT)
    assert day.shape == night.shape, "as duas fotos da torre precisam ter o mesmo tamanho"

    def ed(im):
        g = cv2.GaussianBlur(cv2.cvtColor(im, cv2.COLOR_BGR2GRAY).astype(np.float32), (0, 0), 1.5)
        return np.hypot(cv2.Sobel(g, cv2.CV_32F, 1, 0), cv2.Sobel(g, cv2.CV_32F, 0, 1))

    h, w = day.shape[:2]
    (dx, dy), _ = cv2.phaseCorrelate(ed(day), ed(night), cv2.createHanningWindow((w, h), cv2.CV_32F))
    print(f"torre: entardecer × hora azul deslocadas em {dx:+.2f}, {dy:+.2f} px")
    if max(abs(dx), abs(dy)) > 0.75:
        sys.exit("as fotos da torre não estão alinhadas: a troca de luz mostraria a torre dobrada")
    off = np.clip(lights_off(night) + 0.5, 0, 255).astype(np.uint8)
    man = {}
    k = w / 1280
    x0, pw = round(TOWER_TALL[0] * k), round(TOWER_TALL[1] * k)
    for key, name, img in (("day", "torre", day), ("off", "torre-apagada", off), ("on", "torre-noite", night)):
        # em pé: a janela 4:5 centrada na torre, na escala da versão ampliada (antes das séries, que fecham
        # o grupo com o hash no nome)
        big = np.clip(B.upscale_still(img, f"amb-{name}") + 0.5, 0, 255).astype(np.uint8)
        kl = big.shape[1] / w
        kp = save(os.path.join(OUT_V, name + "-p"), big[:, round(x0 * kl):round((x0 + pw) * kl)])
        print(f"  {name} em pé: {kp['avif']}/{kp['webp']} KB")
        man[key] = series(img, name, OUT_V)
    man["tall"] = {"x": TOWER_TALL[0], "w": TOWER_TALL[1]}
    print("vista de cada faixa de andares")
    views = {k: series(read(path), "andar-" + k, OUT_V) for k, path in FLOOR_VIEWS.items()}
    return {"tower": man, "floorviews": views}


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
            clips[name] = {"file": url(stamp(os.path.join(OUT_C, name), CLIP_SFX)), "frames": len(fr), "fps": FPS, "cut": None if c is None else round(c / FPS, 4),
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
    if "--stamp" in sys.argv:  # só carimba o que já está publicado sem hash no nome (não refaz nada)
        groups = [*man["photos"].values(), *man["views"].values(), *man["floorviews"].values(), *(man["tower"][k] for k in ("day", "off", "on"))]
        for g in groups:
            if not STAMPED.search(g["base"]):
                g["base"] = url(stamp("public" + g["base"]))
        for c in man["clips"].values():
            if not STAMPED.search(c["file"]):
                c["file"] = url(stamp("public" + c["file"], CLIP_SFX))
        json.dump(man, open(MANIFEST, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
        return print("nomes com hash: " + ", ".join(sorted(os.path.basename(x) for x in [g["base"] for g in groups] + [c["file"] for c in man["clips"].values()])))
    if (not only and "--torre" not in sys.argv) or "--fotos" in only:
        man.update(photos())
    man.pop("night", None)
    if "--torre" in sys.argv:
        man.update(tower())
    if (not only and "--torre" not in sys.argv) or "--videos" in only:
        print("passagens entre ambientes")
        man["clips"] = videos()
    json.dump(man, open(MANIFEST, "w", encoding="utf-8"), ensure_ascii=False, indent=1)


if __name__ == "__main__":
    main()
