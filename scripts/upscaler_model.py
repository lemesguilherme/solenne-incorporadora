# Prepara o modelo do upscale 2× usado por build_frames.py: Real-ESRGAN realesr-general-x4v3 com a
# redução de ruído em 0,5 (mistura dos pesos do modelo normal com os do realesr-general-wdn-x4v3, como
# o parâmetro denoise_strength do projeto oficial), convertido para ncnn (roda na GPU via Vulkan).
#
# Pré-requisitos (fora do repositório, em REALESRGAN_DIR, padrão ~/tools/realesrgan-ncnn-vulkan):
#   realesrgan-ncnn-vulkan-20220424-windows.zip extraído (github.com/xinntao/Real-ESRGAN, release v0.2.5.0)
#   realesr-general-x4v3.pth e realesr-general-wdn-x4v3.pth (mesma release)
#   pip install torch pnnx
# Saída: REALESRGAN_DIR/models/realesr-general-dn50-x4.{param,bin}
# Uso: python scripts/upscaler_model.py
import os
import re
import shutil

import torch
from torch import nn
from torch.nn import functional as F

DIR = os.path.expanduser(os.environ.get("REALESRGAN_DIR", "~/tools/realesrgan-ncnn-vulkan"))
NAME = "realesr-general-dn50-x4"
DN = 0.5


class SRVGGNetCompact(nn.Module):
    """A arquitetura do realesr-general-x4v3 (64 canais, 32 convoluções, PReLU, pixel shuffle 4×)."""

    def __init__(self, nf=64, nc=32, up=4):
        super().__init__()
        self.up = up
        body = [nn.Conv2d(3, nf, 3, 1, 1), nn.PReLU(nf)]
        for _ in range(nc):
            body += [nn.Conv2d(nf, nf, 3, 1, 1), nn.PReLU(nf)]
        body.append(nn.Conv2d(nf, 3 * up * up, 3, 1, 1))
        self.body = nn.ModuleList(body)
        self.ps = nn.PixelShuffle(up)

    def forward(self, x):
        o = x
        for m in self.body:
            o = m(o)
        return self.ps(o) + F.interpolate(x, scale_factor=self.up, mode="nearest")


def load(p):
    d = torch.load(p, map_location="cpu", weights_only=True)
    return d.get("params_ema", d.get("params", d))


def main():
    import pnnx

    a = load(os.path.join(DIR, "realesr-general-x4v3.pth"))
    b = load(os.path.join(DIR, "realesr-general-wdn-x4v3.pth"))
    net = SRVGGNetCompact()
    net.load_state_dict({k: DN * a[k] + (1 - DN) * b[k] for k in a})
    net.eval()
    work = os.path.join(DIR, "conv")
    os.makedirs(work, exist_ok=True)
    cwd = os.getcwd()
    os.chdir(work)
    try:
        # duas formas de entrada: a conversão sai com altura e largura dinâmicas
        pnnx.export(net, "model.pt", (torch.rand(1, 3, 64, 64),), (torch.rand(1, 3, 96, 80),))
    finally:
        os.chdir(cwd)
    # o executável do Real-ESRGAN procura as camadas de entrada e saída por "data" e "output"
    param = open(os.path.join(work, "model.ncnn.param")).read()
    param = re.sub(r"\bin0\b", "data", re.sub(r"\bout0\b", "output", param))
    open(os.path.join(DIR, "models", NAME + ".param"), "w", newline="\n").write(param)
    shutil.copy(os.path.join(work, "model.ncnn.bin"), os.path.join(DIR, "models", NAME + ".bin"))
    print("ok:", os.path.join(DIR, "models", NAME))


if __name__ == "__main__":
    main()
