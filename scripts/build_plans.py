# Plantas 3D das tipologias: roda o Blender sem interface e publica o que o site serve.
#   src/plans.json                       ambientes, vãos e áreas (de scripts/blender/plans.py)
#   public/plantas/<nome>.glb            modelo comprimido (meshopt, texturas WebP de até 1K); máx. 1,5 MB
#   public/plantas/<nome>[-m].{avif,webp} poster renderizado no Cycles (1920 e 1200 px): reserva sem WebGL,
#                                        com movimento reduzido ou GPU fraca, e imagem do README
# Os .blend, as texturas assadas e os renders ficam em scripts/.cache/blender (fora do git).
# Requer o Blender (BLENDER=caminho do executável, ou o caminho padrão de instalação).
# Uso: python -X utf8 scripts/build_plans.py [garden tipo cobertura] [--no-render] [--samples=N]
import glob
import os
import shutil
import subprocess
import sys

import cv2

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import build_ambientes as A  # noqa: E402

CACHE, OUT = "scripts/.cache/blender", "public/plantas"
MAX_MB = 1.5


def blender():
    cands = [os.environ.get("BLENDER"), shutil.which("blender")]
    cands += sorted(glob.glob(r"C:\Program Files\Blender Foundation\Blender *\blender.exe"), reverse=True)
    cands += ["/Applications/Blender.app/Contents/MacOS/Blender"]
    for c in cands:
        if c and os.path.exists(c):
            return c
    raise SystemExit("Blender não encontrado: instale de blender.org ou aponte BLENDER para o executável")


def main():
    args = sys.argv[1:]
    names = [a for a in args if not a.startswith("--")] or ["garden", "tipo", "cobertura"]
    subprocess.run([sys.executable, "-X", "utf8", "scripts/blender/plans.py"], check=True)
    subprocess.run([blender(), "-b", "-P", "scripts/blender/build_plans.py", "--", *args], check=True, stdout=subprocess.DEVNULL)
    os.makedirs(OUT, exist_ok=True)
    bad = 0
    for n in names:
        mb = os.path.getsize(f"{CACHE}/{n}.glb") / 1e6
        shutil.copy(f"{CACHE}/{n}.glb", f"{OUT}/{n}.glb")
        line = f"{n}.glb {mb:.2f} MB"
        if mb > MAX_MB:
            bad += 1
            line += f"  ✖ acima de {MAX_MB} MB"
        if "--no-render" not in args:
            img = cv2.imread(f"{CACHE}/{n}.png")
            kb = A.save(f"{OUT}/{n}", cv2.resize(img, (1920, 1200), interpolation=cv2.INTER_AREA))
            km = A.save(f"{OUT}/{n}-m", cv2.resize(img, (1200, 750), interpolation=cv2.INTER_AREA))
            line += f" · poster {kb['avif']}/{kb['webp']} KB · -m {km['avif']}/{km['webp']} KB"
        print(line)
    sys.exit(1 if bad else 0)


if __name__ == "__main__":
    main()
