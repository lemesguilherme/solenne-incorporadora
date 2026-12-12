# Versões AVIF (q65) das séries que pesam: public/frames, public/frames-l e public/frames-mp.
# Refaz a saída final de cada quadro (antes da compressão) a partir do cache do pipeline, do mesmo jeito
# que scripts/build_frames.py (tom do quadro composto + detalhe do upscale + estabilização temporal +
# gesso exato no estúdio e, perto de cada keyframe, a extensão da imagem de repouso, com o plano de
# scripts/extend_stills.py, e o detalhe levado por fluxo óptico, com o plano de scripts/fluxo.py), e grava
# só os .avif ao lado dos .webp, que nunca são tocados.
#
# Seguro para rodar e interromper:
# - pula os .avif que já existem (se cair, rodar de novo retoma de onde parou);
# - cada arquivo é gravado num .tmp e renomeado no fim (nunca fica um .avif pela metade);
# - no máximo --jobs processos (padrão 4), cada codificação com 2 threads, para não esgotar a memória;
# - confere antes de começar que o cache ainda gera exatamente os WebP publicados (mesmos bytes);
# - só no fim, com as três séries completas, escreve src/avif.json, que liga o AVIF no site.
#
# Requer o cache de um `npm run assets` (scripts/.cache/composed e scripts/.cache/up), os vídeos e o
# keyframe do estúdio em assets/ e Pillow com AVIF.
# Uso: python -X utf8 scripts/build_avif.py [--jobs=4] [--out=public] [--frames=1-493]
import json
import multiprocessing as mp
import os
import sys
import time

import cv2
import numpy as np
from PIL import Image

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import build_frames as B  # noqa: E402
import extend_stills as X  # noqa: E402
import fluxo as F  # noqa: E402

AVIF_Q = 65  # ~28% menor que o WebP com a mesma fidelidade (SSIM); a textura fina cai ~3%
SERIES = ("frames", "frames-l", "frames-mp")
MANIFEST = "src/avif.json"


def arg(name, default):
    return next((a.split("=", 1)[1] for a in sys.argv if a.startswith(f"--{name}=")), default)


def chains(gen):
    """Grupos de quadros em que a estabilização é contínua (ela recomeça em cada corte)."""
    out = []
    for s in gen["frames"]["segments"]:
        g = list(range(s["from"], s["to"] + 1))
        if s["cut"] or not out:
            out.append({"segs": [s], "g": g})
        else:
            out[-1]["segs"].append(s)
            out[-1]["g"] += g
    return out


def studio_masks(ns):
    """Máscara da maquete nos quadros c1/n do estúdio, alinhada como no passo 1 do build_frames:
    homografia a partir da âncora (c1/0), cada quadro partindo do vizinho já alinhado."""
    kf = B.KEYFRAMES[0]
    small = cv2.resize(cv2.imread(kf["file"]), (B.W, B.H), interpolation=cv2.INTER_AREA)
    mask = B.studio_mask(small)
    frames = B.read_frames("c1", set(ns) | {0})
    warps = {0: B.ecc(small, frames[0])[0]}
    for n in sorted(ns):
        if n in warps:
            continue
        prev = warps[max(k for k in warps if k < n)]
        try:
            warps[n] = B.ecc(small, frames[n], prev)[0]
        except cv2.error:
            warps[n] = prev
    return {n: cv2.warpPerspective(mask, warps[n], (B.W, B.H), flags=cv2.INTER_LINEAR + cv2.WARP_INVERSE_MAP,
                                   borderMode=cv2.BORDER_CONSTANT, borderValue=0) for n in ns}


def save_avif(path, bgr):
    tmp = path + ".tmp"
    Image.fromarray(cv2.cvtColor(bgr, cv2.COLOR_BGR2RGB)).save(tmp, "AVIF", quality=AVIF_Q, speed=4, max_threads=2)
    os.replace(tmp, path)


def work(job):
    """Um grupo contínuo: refaz a saída de cada quadro em ordem e grava os .avif que faltam."""
    chain, out_dir, wanted, crop_x, q = job
    cv2.setNumThreads(2)
    import hashlib
    first = chain["g"][0]
    src = {}
    for s in chain["segs"]:
        for k, g in enumerate(range(s["from"], s["to"] + 1)):
            src[g] = (s["name"], s["video"], s["src"][0] + k)
    last = max(g for g in chain["g"] if g in wanted) if any(g in wanted for g in chain["g"]) else 0
    studio = [src[g][2] for g in chain["g"] if src[g][0] == "studio" and g <= last]
    masks = studio_masks(studio) if studio else {}
    stab = B.Stabilizer()
    ext = X.Extender()
    flow = F.Flow()
    # o detalhe por fluxo depende do quadro anterior: até o último .avif que falta, ele roda sempre
    missing = [g for g in chain["g"] if g in wanted and any(not os.path.exists(os.path.join(out_dir, d, f"{g:04d}.avif"))
                                                           for d in (["frames", "frames-l"] + (["frames-mp"] if g % 2 == 1 else [])))]
    need = max(missing) if missing else 0
    for g in chain["g"]:
        if g > last:
            break
        p = f"{g:04d}"
        targets = [("frames", (B.W, B.H)), ("frames-l", (2560, 1440))] + ([("frames-mp", None)] if g % 2 == 1 else [])
        todo = [(d, size) for d, size in targets if g in wanted and not os.path.exists(os.path.join(out_dir, d, p + ".avif"))]
        comp = cv2.imread(os.path.join(B.COMPOSED, p + ".png"))
        if comp is None:
            raise SystemExit(f"quadro composto {p} fora do cache: rode npm run assets")
        key = hashlib.sha1(B.UP_MODEL.encode() + comp.tobytes()).hexdigest()[:20]
        up = cv2.imread(os.path.join(B.UP_CACHE, key + ".png"))
        if up is None:
            raise SystemExit(f"upscale do quadro {p} fora do cache: rode npm run assets")
        up = up.astype(np.float32)
        # a estabilização depende do quadro anterior: roda sempre, mesmo quando o .avif já existe
        base = cv2.resize(comp, (B.W2, B.H2), interpolation=cv2.INTER_CUBIC).astype(np.float32)
        up = B.lowpass(base, B.TONE_SIGMA) + up - B.lowpass(up, B.TONE_SIGMA)
        f = stab(comp, up)
        m = None
        if src[g][0] == "studio":
            m = cv2.resize(masks[src[g][2]], (B.W2, B.H2), interpolation=cv2.INTER_LINEAR)[..., None]
            f = m * f + (1 - m) * B.GESSO[::-1]
        if not todo and g != first and not (g in flow and g < need):
            q.put(("pulou", g, 0))
            continue
        out = flow.apply(g, ext.apply(g, np.clip(f + 0.5, 0, 255).astype(np.uint8), m))
        o1 = cv2.resize(out, (B.W, B.H), interpolation=cv2.INTER_AREA)
        if g == first:
            # o cache ainda gera exatamente o WebP publicado? (senão os AVIF não seriam o mesmo quadro)
            pub = open(os.path.join("public", "frames", p + ".webp"), "rb").read()
            if cv2.imencode(".webp", o1, [cv2.IMWRITE_WEBP_QUALITY, 82])[1].tobytes() != pub:
                q.put(("erro", g, f"o cache não reproduz public/frames/{p}.webp (rode npm run assets)"))
                return
        for d, size in todo:
            if d == "frames":
                img = o1
            elif d == "frames-l":
                img = cv2.resize(out, size, interpolation=cv2.INTER_AREA)
            else:
                x0 = 2 * crop_x[g - 1]
                img = cv2.resize(out[:, x0:x0 + 2 * B.PORTRAIT_W], B.PORTRAIT_OUT, interpolation=cv2.INTER_AREA)
            save_avif(os.path.join(out_dir, d, p + ".avif"), img)
        q.put(("feito", g, len(todo)))


def expected(count, d):
    return [g for g in range(1, count + 1) if d != "frames-mp" or g % 2 == 1]


def main():
    jobs = max(1, min(4, int(arg("jobs", 4))))
    out_dir = arg("out", "public")
    gen = json.load(open(B.GEN, encoding="utf-8"))
    count = gen["frames"]["count"]
    a, b = (int(x) for x in arg("frames", f"1-{count}").split("-"))
    wanted = set(range(a, b + 1))
    crop_x = [round(x * B.W / 1280) for x in gen["portrait"]["x"]]
    for d in SERIES:
        os.makedirs(os.path.join(out_dir, d), exist_ok=True)
        for f in os.listdir(os.path.join(out_dir, d)):  # restos de uma execução interrompida
            if f.endswith(".avif.tmp"):
                os.remove(os.path.join(out_dir, d, f))
    total = sum(len([g for g in expected(count, d) if g in wanted]) for d in SERIES)
    have = sum(1 for d in SERIES for g in expected(count, d) if g in wanted and os.path.exists(os.path.join(out_dir, d, f"{g:04d}.avif")))
    print(f"AVIF q{AVIF_Q}: {have} de {total} arquivos já prontos · {jobs} processos", flush=True)
    t0 = time.time()
    if have < total:
        cs = sorted(chains(gen), key=lambda c: -len(c["g"]))
        with mp.Manager() as m:
            q = m.Queue()
            with mp.Pool(jobs) as pool:
                res = pool.map_async(work, [(c, out_dir, wanted, crop_x, q) for c in cs])
                done, frames, last_print = have, 0, 0
                while not (res.ready() and q.empty()):
                    try:
                        kind, g, n = q.get(timeout=1)
                    except Exception:
                        continue
                    if kind == "erro":
                        pool.terminate()
                        raise SystemExit(f"parado: {n}")
                    done += n if kind == "feito" else 0
                    frames += kind == "feito" and n > 0
                    now = time.time()
                    if now - last_print > 10 or done == total:
                        rate = (done - have) / max(1e-6, now - t0)
                        eta = (total - done) / rate / 60 if rate > 0 else float("nan")
                        print(f"  {done}/{total} arquivos · {now - t0:.0f}s · faltam ~{eta:.0f} min", flush=True)
                        last_print = now
                res.get()
    # manifesto: liga cada série só se ela estiver completa (no public/ de verdade)
    if out_dir == "public":
        man = {d: all(os.path.exists(os.path.join(out_dir, d, f"{g:04d}.avif")) for g in expected(count, d)) for d in SERIES}
        tmp = MANIFEST + ".tmp"
        with open(tmp, "w", encoding="utf-8", newline="\n") as fh:
            json.dump(man, fh, indent=1)
            fh.write("\n")
        os.replace(tmp, MANIFEST)
        print(f"{MANIFEST}: {man}")
    mb = {d: round(sum(os.path.getsize(os.path.join(out_dir, d, f)) for f in os.listdir(os.path.join(out_dir, d)) if f.endswith(".avif")) / 1e6, 1) for d in SERIES}
    print(f"ok em {time.time() - t0:.0f}s · MB em AVIF: {mb}")


if __name__ == "__main__":
    main()
