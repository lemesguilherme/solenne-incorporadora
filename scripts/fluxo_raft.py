# Fluxo óptico denso (RAFT) entre pares de quadros compostos, para scripts/fluxo.py. Roda num ambiente à
# parte, com PyTorch e torchvision com CUDA (veja o README), porque o resto do build não depende deles.
# Entrada: um JSON com [{"a": caminho, "b": caminho, "out": caminho.npz}]; grava em cada .npz o fluxo
# a→b ("f") e b→a ("b"), em px de 1920, guardados em 960 × 540 (float16).
# O cálculo é feito em 1440 × 810: em 1080p o volume de correlação não cabe em 6 GB de memória de vídeo.
# Uso: .venv-fluxo/Scripts/python scripts/fluxo_raft.py pares.json
import json
import os
import sys
import time

import cv2
import numpy as np
import torch
import torch.nn.functional as F
from torchvision.models.optical_flow import Raft_Large_Weights, raft_large

SW, SH = 1440, 810
KEEP = (960, 540)


def main():
    jobs = [j for j in json.load(open(sys.argv[1], encoding="utf-8")) if not os.path.exists(j["out"])]
    if not jobs:
        return
    dev = "cuda" if torch.cuda.is_available() else "cpu"
    net = raft_large(weights=Raft_Large_Weights.DEFAULT).eval().to(dev)
    cache = {}

    def prep(path):
        if path not in cache:
            if len(cache) > 12:
                cache.pop(next(iter(cache)))
            im = cv2.resize(cv2.imread(path), (SW, SH), interpolation=cv2.INTER_AREA)
            t = torch.from_numpy(cv2.cvtColor(im, cv2.COLOR_BGR2RGB)).permute(2, 0, 1)[None].float() / 127.5 - 1
            cache[path] = F.pad(t, (0, 0, 0, 6), mode="replicate")  # 810 → 816 (múltiplo de 8)
        return cache[path].to(dev)

    @torch.no_grad()
    def flow(a, b):
        out = net(a, b, num_flow_updates=24)[-1][0, :, :SH].permute(1, 2, 0).float().cpu().numpy()
        return (cv2.resize(out, KEEP, interpolation=cv2.INTER_AREA) * (1920 / SW)).astype(np.float16)

    t0 = time.time()
    for k, j in enumerate(jobs):
        a, b = prep(j["a"]), prep(j["b"])
        tmp = j["out"] + ".tmp.npz"
        np.savez_compressed(tmp, f=flow(a, b), b=flow(b, a))
        os.replace(tmp, j["out"])
        if (k + 1) % 20 == 0 or k + 1 == len(jobs):
            print(f"  fluxo {k + 1}/{len(jobs)} · {time.time() - t0:.0f}s ({dev})", flush=True)


if __name__ == "__main__":
    main()
