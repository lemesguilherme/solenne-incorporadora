# Detalhe das fontes nítidas levado aos quadros vizinhos por fluxo óptico, nos trechos em que a câmera anda
# devagar (X.FLOW_ZONES: a torre e a aproximação, a sala e o fim do rooftop). É a etapa seguinte à extensão
# por homografia (scripts/extend_stills.py), para onde a cena tem paralaxe e uma homografia não basta.
#
# Fontes ("âncoras"):
#   - as âncoras refeitas em alta definição (assets/ancoras/hd/aNNNN_trecho.png) que caem nesses trechos e
#     passam na conferência de alinhamento;
#   - os quadros em que a extensão por homografia já entrega a textura inteira de um keyframe (peso 1), na
#     borda do alcance dela: dali o detalhe do keyframe segue por fluxo.
# Para cada quadro e cada âncora próxima (até duas, por deslocamento acumulado da câmera):
#   - fluxo denso nos dois sentidos entre os quadros compostos (RAFT, scripts/fluxo_raft.py);
#   - confiança por pixel: consistência ida e volta, diferença de tom depois de levar um quadro ao outro e
#     distância percorrida (o detalhe some aos poucos entre 14 e 30 px de deslocamento);
#   - o detalhe fino (passa-alta) vem da âncora levada pelo fluxo, o tom (passa-baixa) fica o do quadro;
#   - onde a confiança falha (oclusão, borda que entra em cena) fica a textura do próprio quadro;
#   - entre duas âncoras refeitas, mistura pela proximidade e pela confiança de cada uma; entre um keyframe
#     e uma âncora refeita, o keyframe (a fonte em 4K) manda onde chega e a âncora preenche o resto;
#   - o que foi trocado é estabilizado no tempo (parte do quadro anterior, levada pelo movimento).
# Onde nenhuma âncora alcança, o quadro sai idêntico ao que já estava publicado.
#
# Regrava só os quadros alterados (WebP das quatro séries; os AVIF deles são apagados e refeitos pelo
# scripts/build_avif.py) e registra em src/generated.json `flow: {v, ranges}`: a versão vai na URL.
# Requer o cache de um `npm run assets`, o plano de scripts/extend_stills.py e, para calcular fluxos que
# ainda não estão no cache, o ambiente com PyTorch e CUDA (.venv-fluxo, ou FLUXO_PYTHON; veja o README).
# Uso: python -X utf8 scripts/fluxo.py [--plan] [--out=public]
import hashlib
import json
import os
import re
import subprocess
import sys

import cv2
import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import build_frames as B  # noqa: E402
import extend_stills as X  # noqa: E402

W, H, W2, H2 = B.W, B.H, B.W2, B.H2
CACHE = "scripts/.cache/fluxo"
PLAN = "scripts/.cache/fluxo.json"
STEPS = "scripts/.cache/passo.json"
NEAR = 30.0  # px (1920) de deslocamento acumulado da câmera: além disso a âncora nem é tentada
FADE = (14.0, 30.0)  # px: o detalhe da âncora vale inteiro até 14 px de deslocamento e some em 30
E_LO, E_HI = 0.6, 2.0  # px: erro de ida e volta do fluxo (confiança 1 → 0)
T_LO, T_HI = 10.0, 25.0  # /255: diferença de tom entre o quadro e o quadro da âncora levado até ele
STAB_A = 0.35  # peso do quadro anterior no detalhe trocado
KEEP = (960, 540)  # tamanho em que os fluxos ficam guardados
PYTHON = os.environ.get("FLUXO_PYTHON", ".venv-fluxo/Scripts/python.exe" if os.name == "nt" else ".venv-fluxo/bin/python")


def ss(t):
    t = np.clip(t, 0, 1)
    return t * t * (3 - 2 * t)


def comp_path(g):
    return os.path.join(B.COMPOSED, f"{g:04d}.png")


_sha = {}


def comp_sha(g):
    if g not in _sha:
        _sha[g] = hashlib.sha1(open(comp_path(g), "rb").read()).hexdigest()
    return _sha[g]


def pair_file(g, a):
    """O arquivo do cache com os fluxos entre o quadro g e o quadro da âncora (muda se um deles mudar)."""
    key = hashlib.sha1((comp_sha(g) + comp_sha(a)).encode()).hexdigest()[:12]
    return os.path.join(CACHE, f"{g:04d}_{a:04d}_{key}.npz")


def texture_mask(gray):
    gm = np.hypot(cv2.Sobel(gray, cv2.CV_32F, 1, 0), cv2.Sobel(gray, cv2.CV_32F, 0, 1))
    return gm > np.percentile(gm, 70)


def camera_steps(count):
    """step[g] = quanto a imagem anda do quadro g-1 para o g (px de 1920, mediana onde há textura)."""
    sig = hashlib.sha1(",".join(str(os.path.getsize(comp_path(g))) for g in range(1, count + 1)).encode()).hexdigest()
    if os.path.exists(STEPS):
        saved = json.load(open(STEPS))
        if saved.get("sig") == sig:
            return saved["step"]
    dis = cv2.DISOpticalFlow_create(cv2.DISOPTICAL_FLOW_PRESET_MEDIUM)
    step, prev = [0.0, 0.0], None
    for g in range(1, count + 1):
        im = cv2.imread(comp_path(g), cv2.IMREAD_GRAYSCALE)
        if prev is not None:
            f = dis.calc(prev, im, None)
            step.append(round(float(np.median(np.hypot(f[..., 0], f[..., 1])[texture_mask(im)])), 3))
        prev = im
    os.makedirs(os.path.dirname(STEPS), exist_ok=True)
    json.dump({"sig": sig, "step": step}, open(STEPS, "w"))
    return step


def make_plan(gen, log=print):
    """{anchors: {nome: {frame, file, a} ou {frame, src, h}}, frames: {quadro: [nomes]}}"""
    import build_avif as A
    ext = X.Extender()
    count = gen["frames"]["count"]
    step = camera_steps(count)
    cum = np.cumsum(step)
    chains = [c["g"] for c in A.chains(gen)]
    chain_of = {g: k for k, c in enumerate(chains) for g in c}
    zone_of = lambda g: next((k for k, (a, b) in enumerate(X.FLOW_ZONES) if a <= g <= b), None)
    full = {g for g, parts in ext.plan.items() if len(parts) == 1 and parts[0]["w"] >= 0.999}
    taken = {st["frame"] for st in gen["stills"] + gen.get("fixed", [])}
    anchors = {}
    files = sorted(f for f in os.listdir(X.ANCHOR_DIR) if re.fullmatch(r"a\d{4}_\w+\.png", f)) if os.path.isdir(X.ANCHOR_DIR) else []
    for f in files:
        g, path = int(f[1:5]), os.path.join(X.ANCHOR_DIR, f).replace("\\", "/")
        if zone_of(g) is None or g in taken or g in full:
            continue
        im = cv2.imread(path)
        if im is None or (im.shape[1], im.shape[0]) != X.ANCHOR_SIZE:
            log(f"  âncora {f}: pulada (ilegível ou fora de {X.ANCHOR_SIZE[0]}×{X.ANCHOR_SIZE[1]})")
            continue
        hm, d, cc = X.align_anchor(im, X.composed_gray(g))
        if d > X.ANCHOR_MAX or cc < X.ANCHOR_CC:
            log(f"  âncora {f}: pulada (deslocamento {d:.2f} px, correlação {cc:.3f}; limites {X.ANCHOR_MAX} px e {X.ANCHOR_CC})")
            continue
        log(f"  âncora {f}: ok (deslocamento {d:.2f} px, correlação {cc:.3f})")
        anchors[f[:-4]] = {"frame": g, "file": path, "a": [round(float(x), 9) for x in hm.ravel()]}
    for g in sorted(full):  # borda do alcance de um keyframe, com vizinho do mesmo trecho que ainda não tem a textura inteira
        if zone_of(g) is None:
            continue
        if any(n not in full and zone_of(n) == zone_of(g) and chain_of.get(n) == chain_of[g] for n in (g - 1, g + 1)):
            p = ext.plan[g][0]
            anchors[f"{p['src']}@{g}"] = {"frame": g, "src": p["src"], "h": p["h"]}
    frames = {}
    for g in range(1, count + 1):
        if zone_of(g) is None or g in full:
            continue
        near = sorted((abs(float(cum[g] - cum[a["frame"]])), n) for n, a in anchors.items()
                      if chain_of[a["frame"]] == chain_of[g] and zone_of(a["frame"]) == zone_of(g))
        seen, pick = set(), []
        for d, n in near:  # até duas, e de um mesmo keyframe só o quadro mais próximo
            src = anchors[n].get("src", n)
            if d <= NEAR and src not in seen and len(pick) < 2:
                seen.add(src)
                pick.append(n)
        near = pick
        if near:
            frames[g] = near
    return {"anchors": anchors, "frames": frames}


def version(plan, gen):
    blob = json.dumps(plan, sort_keys=True).encode() + gen.get("extend", {}).get("v", "").encode()
    blob += json.dumps([NEAR, FADE, E_LO, E_HI, T_LO, T_HI, STAB_A, 2]).encode()
    for n in sorted(plan["anchors"]):
        a = plan["anchors"][n]
        blob += open(a["file"], "rb").read() if "file" in a else b""
    return hashlib.sha1(blob).hexdigest()[:8]


class Flow:
    """Aplica o plano à saída de um quadro (3840 × 2160, uint8), já com a extensão por homografia.
    Os quadros de um plano contínuo têm de passar em ordem: a estabilização usa o anterior."""

    def __init__(self, plan=None):
        if plan is None:
            plan = json.load(open(PLAN, encoding="utf-8")) if os.path.exists(PLAN) else {"anchors": {}, "frames": {}}
        self.anchors = plan["anchors"]
        self.frames = {int(g): v for g, v in plan["frames"].items()}
        self.ext = X.Extender()
        for n, a in self.anchors.items():
            if "file" in a:
                self.ext.sources[n] = {"file": a["file"], "a": a["a"]}
        self.detail = {}  # nome → (textura fina 3840, máscara 1920, quadro composto float32)
        self.dis = cv2.DISOpticalFlow_create(cv2.DISOPTICAL_FLOW_PRESET_MEDIUM)
        gx, gy = np.meshgrid(np.arange(W, dtype=np.float32), np.arange(H, dtype=np.float32))
        gx2, gy2 = np.meshgrid(np.arange(W2, dtype=np.float32), np.arange(H2, dtype=np.float32))
        self.grid, self.grid2 = (gx, gy), (gx2, gy2)
        self.prev = None  # (quadro, cinza 1920, detalhe trocado já estabilizado)
        self.cover = {}  # quadro → parte da área com textura que recebeu detalhe de âncora

    def __contains__(self, g):
        return g in self.frames

    def anchor(self, name):
        if name not in self.detail:
            a = self.anchors[name]
            while len(self.detail) >= 3:
                self.detail.pop(next(iter(self.detail)))
            hp, valid = self.ext.detail(name if "file" in a else a["src"], np.eye(3).ravel() if "file" in a else a["h"])
            comp = cv2.imread(comp_path(a["frame"])).astype(np.float32)
            self.detail[name] = (hp, cv2.resize(valid, (W, H), interpolation=cv2.INTER_AREA), comp)
        return self.detail[name]

    def confidence(self, f, b, comp, comp_a, valid_a):
        """(0–1, em 1920) de levar a âncora ao quadro pelo fluxo f (quadro → âncora)."""
        gx, gy = self.grid
        mx, my = gx + f[..., 0], gy + f[..., 1]
        inside = ((mx >= 0) & (mx <= W - 1) & (my >= 0) & (my <= H - 1)).astype(np.float32)
        bw = cv2.remap(b, mx, my, cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE)
        e = np.hypot(f[..., 0] + bw[..., 0], f[..., 1] + bw[..., 1])
        wa = cv2.remap(comp_a, mx, my, cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE)
        diff = np.abs(cv2.GaussianBlur(wa, (0, 0), 1.5) - cv2.GaussianBlur(comp, (0, 0), 1.5)).mean(axis=2)
        c = (1 - ss((e - E_LO) / (E_HI - E_LO))) * (1 - ss((diff - T_LO) / (T_HI - T_LO))) * inside
        c *= 1 - ss((np.hypot(f[..., 0], f[..., 1]) - FADE[0]) / (FADE[1] - FADE[0]))
        c *= cv2.remap(valid_a, mx, my, cv2.INTER_LINEAR, borderMode=cv2.BORDER_CONSTANT, borderValue=0)
        # só vale onde a vizinhança inteira é boa, e a borda é suave
        return cv2.GaussianBlur(cv2.erode(c, np.ones((7, 7), np.uint8)), (0, 0), 4)

    def apply(self, g, out):
        names = self.frames.get(g)
        if not names:
            self.prev = None
            return out
        comp_u8 = cv2.imread(comp_path(g))
        comp, gray = comp_u8.astype(np.float32), cv2.cvtColor(comp_u8, cv2.COLOR_BGR2GRAY)
        f0 = out.astype(np.float32)
        hp_g = f0 - B.lowpass(f0, X.SIGMA_X)
        gx2, gy2 = self.grid2
        cs, hps, prox = [], [], []
        for n in names:
            hp_a, valid_a, comp_a = self.anchor(n)
            a = self.anchors[n]["frame"]
            if a == g:
                cs.append(valid_a.copy())
                hps.append(hp_a)
                prox.append(1.0)
                continue
            z = np.load(pair_file(g, a))
            f = cv2.resize(z["f"].astype(np.float32), (W, H), interpolation=cv2.INTER_CUBIC)
            b = cv2.resize(z["b"].astype(np.float32), (W, H), interpolation=cv2.INTER_CUBIC)
            cs.append(self.confidence(f, b, comp, comp_a, valid_a))
            f2 = cv2.resize(f, (W2, H2), interpolation=cv2.INTER_CUBIC) * 2
            hps.append(cv2.remap(hp_a, gx2 + f2[..., 0], gy2 + f2[..., 1], cv2.INTER_LANCZOS4, borderMode=cv2.BORDER_REFLECT))
            prox.append(1 / max(1.0, float(np.median(np.hypot(f[..., 0], f[..., 1])))))
        key = ["src" in self.anchors[n] for n in names]
        if len(names) == 2 and key[0] != key[1]:
            # um keyframe e uma âncora refeita: o keyframe é a fonte com detalhe de verdade (4K) e manda onde
            # chega com confiança; a âncora só preenche o que ele não alcança
            k = key.index(True)
            ws = [None, None]
            ws[k] = cs[k]
            ws[1 - k] = cs[1 - k] * (1 - cs[k])
        else:
            p = np.array(prox) / sum(prox)
            ws = []
            for i in range(len(names)):  # a mais próxima manda; onde uma falha, a outra assume
                w = cs[i] * p[i]
                for j in range(len(names)):
                    if j != i:
                        w = w + p[j] * cs[i] * (1 - cs[j])
                ws.append(w)
        t = np.clip(sum(ws), 0, 1)
        self.cover[g] = round(float(t[texture_mask(gray)].mean()), 3)
        up = lambda x: cv2.resize(x, (W2, H2), interpolation=cv2.INTER_LINEAR)[..., None]
        mix = up(1 - t) * hp_g
        e2 = (1 - t) ** 2
        for w, hp in zip(ws, hps):
            mix += up(w) * hp
            e2 = e2 + w ** 2
        mix *= up(np.clip(e2, 0.25, 1) ** -0.25)  # texturas diferentes somadas perdem energia: compensa em parte
        delta = mix - hp_g
        if self.prev is not None and self.prev[0] == g - 1:
            _, pg, pd = self.prev
            gx, gy = self.grid
            fw = self.dis.calc(gray, pg, None)  # atual → anterior
            bw = self.dis.calc(pg, gray, None)
            bw_at = cv2.remap(bw, gx + fw[..., 0], gy + fw[..., 1], cv2.INTER_LINEAR)
            ok = (np.hypot(fw[..., 0] + bw_at[..., 0], fw[..., 1] + bw_at[..., 1]) < 0.5).astype(np.float32)
            ok = cv2.GaussianBlur(cv2.erode(ok, np.ones((3, 3), np.uint8)), (0, 0), 1.5)
            fw2 = cv2.resize(fw, (W2, H2)) * 2
            warped = cv2.remap(pd, gx2 + fw2[..., 0], gy2 + fw2[..., 1], cv2.INTER_LINEAR, borderMode=cv2.BORDER_REFLECT)
            k = STAB_A * up(ok)
            delta = (1 - k) * delta + k * warped
        self.prev = (g, gray, delta)
        return np.clip(f0 + delta + 0.5, 0, 255).astype(np.uint8)


def ensure_flows(plan):
    os.makedirs(CACHE, exist_ok=True)
    jobs = []
    for g, names in plan["frames"].items():
        for n in names:
            a = plan["anchors"][n]["frame"]
            if a != g and not os.path.exists(pair_file(g, a)):
                jobs.append({"a": comp_path(g), "b": comp_path(a), "out": pair_file(g, a)})
    if not jobs:
        return
    if not os.path.exists(PYTHON):
        raise SystemExit(f"faltam {len(jobs)} fluxos no cache e o ambiente {PYTHON} não existe (veja o README)")
    lst = os.path.join(CACHE, "pares.json")
    json.dump(jobs, open(lst, "w", encoding="utf-8"))
    print(f"  {len(jobs)} pares de quadros sem fluxo no cache: calculando", flush=True)
    subprocess.run([os.path.abspath(PYTHON), "-X", "utf8", os.path.join(os.path.dirname(os.path.abspath(__file__)), "fluxo_raft.py"), lst], check=True)
    os.remove(lst)


def main():
    import build_avif as A
    gen = json.load(open(B.GEN, encoding="utf-8"))
    out_dir = X.arg("out", "public")
    plan = make_plan(gen)
    frames = plan["frames"]
    for n, a in sorted(plan["anchors"].items(), key=lambda x: x[1]["frame"]):
        mine = sorted(g for g, names in frames.items() if n in names)
        print(f"{n} (quadro {a['frame']}): alcança {X.ranges(mine)}")
    print(f"quadros com detalhe por fluxo: {X.ranges(frames)} ({len(frames)})")
    if "--plan" in sys.argv:
        return
    ensure_flows(plan)
    crop_x = [round(x * W / 1280) for x in gen["portrait"]["x"]]
    for d in X.SERIES:
        os.makedirs(os.path.join(out_dir, d), exist_ok=True)
    ext, flow = X.Extender(), Flow(plan)
    done = 0
    for chain in A.chains(gen):
        mine = [g for g in chain["g"] if g in frames]
        if not mine:
            continue
        for g, out, m in X.base_outputs(chain, max(mine)):
            if g not in frames:
                continue
            for path in X.write_series(flow.apply(g, ext.apply(g, out, m)), g, crop_x, out_dir):
                avif = path[:-5] + ".avif"
                if out_dir == "public" and os.path.exists(avif):
                    os.remove(avif)  # o build_avif refaz só os que faltam
            done += 1
            if done % 10 == 0:
                print(f"  {done}/{len(frames)} quadros", flush=True)
    print("cobertura (parte da área com textura que recebeu detalhe de âncora):")
    print("   " + " ".join(f"{g}:{c:.2f}" for g, c in sorted(flow.cover.items())))
    v = version(plan, gen)
    if out_dir == "public":
        json.dump({"v": v, **plan, "cover": flow.cover}, open(PLAN, "w", encoding="utf-8"))
        gen["flow"] = {"v": v, "ranges": X.ranges(frames)}
        json.dump(gen, open(B.GEN, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
        print(f"{PLAN} e {B.GEN}: versão {v}")
    else:
        json.dump({"v": v, **plan, "cover": flow.cover}, open(os.path.join(out_dir, "fluxo.json"), "w", encoding="utf-8"))
    print(f"ok: {done} quadros em {out_dir}")


if __name__ == "__main__":
    main()
