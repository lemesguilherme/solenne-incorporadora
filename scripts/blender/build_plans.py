# Plantas humanizadas em corte das três tipologias, modeladas a partir de scripts/blender/plans.py.
# Roda dentro do Blender, sem interface:
#   blender -b -P scripts/blender/build_plans.py -- [garden tipo cobertura] [--no-render] [--samples=N]
# (quem chama, converte os posters e confere os tamanhos é scripts/build_plans.py)
#
# Cada tipologia vira um .glb com esta estrutura (os nomes são o contrato com o site):
#   nivel0, nivel1            um vazio por nível (a Cobertura tem dois; o de cima fica na altura real)
#     casca                   paredes cortadas a 1,20 m (topo em gesso), pisos, lajes e marcenaria fixa
#     vidros                  caixilhos e guarda-corpos
#     mobilia                 mobiliário solto: é o que o botão "mobiliada / vazia" liga e desliga
#     amb_<nome>              um vazio no centro de cada ambiente (sala, cozinha, suite, banho, terraco…),
#                             com rótulo, área e retângulo nas propriedades: são os hotspots
# Texturas: travertino, carvalho, nogueira e deck saem de materiais procedurais, assadas em 1K ou 512 px e
# repetidas por coordenada de mundo (as juntas das placas e das tábuas caem nas bordas da textura). A
# oclusão de ambiente de cada casca é assada em 1K num segundo canal de UV.
# Saídas: scripts/.cache/blender/<nome>.glb, <nome>.png (poster no Cycles) e <nome>.blend.
import math
import os
import random
import sys

import bmesh
import bpy
from mathutils import Vector

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from plans import PLANS  # noqa: E402

ARGS = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
NAMES = [a for a in ARGS if a in PLANS] or list(PLANS)
RENDER = "--no-render" not in ARGS
SAMPLES = int(next((a.split("=")[1] for a in ARGS if a.startswith("--samples=")), 160))
CACHE = os.path.normpath(os.path.join(HERE, "..", ".cache", "blender"))
os.makedirs(CACHE, exist_ok=True)

CUT = 1.2  # altura do corte
T_EXT, T_INT = 0.25, 0.15
E = 1e-6
TILE = {"travertino": 2.4, "carvalho": 2.4, "nogueira": 1.2, "deck": 1.6}  # metros por repetição
TEX_PX = {"travertino": 1024, "carvalho": 1024, "nogueira": 512, "deck": 512}
# cor (sRGB), rugosidade, metal, alfa
FLAT = {
    "gesso": ("#D9D5CD", 0.9, 0, 1), "parede": ("#EDECE5", 0.85, 0, 1), "grama": ("#8E9A6C", 1.0, 0, 1),
    "louca": ("#F4F2EC", 0.25, 0, 1), "agua": ("#9CC9C6", 0.08, 0, 1), "vidro": ("#CFE3E6", 0.05, 0, 0.28),
    "bronze": ("#8A6B46", 0.38, 0.85, 1), "linho": ("#E9E3D6", 0.95, 0, 1), "almofada": ("#D6CCBA", 0.95, 0, 1),
    "tapete": ("#CDC3B0", 1.0, 0, 1), "madeira": ("#6A4428", 0.55, 0, 1), "pedra": ("#BFB5A3", 0.9, 0, 1),
    "folha": ("#6F7D55", 0.95, 0, 1), "tronco": ("#6B5B49", 0.95, 0, 1), "sebe": ("#647349", 1.0, 0, 1),
    "luz": ("#FFE9C4", 0.6, 0, 1), "cumaru": ("#8A5F3A", 0.6, 0, 1),
}


def srgb(hexa):
    c = [int(hexa[i:i + 2], 16) / 255 for i in (1, 3, 5)]
    return [x / 12.92 if x <= 0.04045 else ((x + 0.055) / 1.055) ** 2.4 for x in c] + [1.0]


def sock(sockets, name, kind=None):
    return next(s for s in sockets if s.name == name and (kind is None or s.type == kind))


# ---------------------------------------------------------------- texturas procedurais, assadas

def ramp(nt, stops):
    n = nt.nodes.new("ShaderNodeValToRGB")
    els = n.color_ramp.elements
    while len(els) < len(stops):
        els.new(0.5)
    for el, (pos, col) in zip(els, stops):
        el.position, el.color = pos, srgb(col)
    return n


def grain(nt, k, wav, per_piece, piece_fac, detail, rough):
    """Ruído 1D ao longo de y (veios correndo em x), ondulado por um seno de período 1 em x: a textura
    repete em x sem emenda. `piece_fac` desloca o veio de cada peça (tábua ou placa)."""
    tc = nt.nodes.new("ShaderNodeTexCoord")
    sep = nt.nodes.new("ShaderNodeSeparateXYZ")
    nt.links.new(tc.outputs["UV"], sep.inputs[0])

    def math_(op, a, b=None):
        n = nt.nodes.new("ShaderNodeMath")
        n.operation = op
        for i, v in enumerate((a, b)):
            if v is None:
                continue
            if isinstance(v, (int, float)):
                n.inputs[i].default_value = v
            else:
                nt.links.new(v, n.inputs[i])
        return n.outputs[0]

    s = math_("SINE", math_("MULTIPLY", sep.outputs[0], 2 * math.pi))
    w = math_("ADD", math_("MULTIPLY", sep.outputs[1], k), math_("MULTIPLY", s, wav))
    if piece_fac is not None:
        w = math_("ADD", w, math_("MULTIPLY", piece_fac, per_piece))
    comb = nt.nodes.new("ShaderNodeCombineXYZ")
    nt.links.new(w, comb.inputs[1])
    noise = nt.nodes.new("ShaderNodeTexNoise")
    nt.links.new(comb.outputs[0], noise.inputs["Vector"])
    noise.inputs["Scale"].default_value = 1.0
    noise.inputs["Detail"].default_value = detail
    noise.inputs["Roughness"].default_value = rough
    return tc, noise.outputs[0]


def mix(nt, mode, a, b, fac=1.0):
    n = nt.nodes.new("ShaderNodeMix")
    n.data_type, n.blend_type = "RGBA", mode
    f = sock(n.inputs, "Factor", "VALUE")
    if isinstance(fac, float):
        f.default_value = fac
    else:
        nt.links.new(fac, f)
    nt.links.new(a, sock(n.inputs, "A", "RGBA"))
    nt.links.new(b, sock(n.inputs, "B", "RGBA"))
    return sock(n.outputs, "Result", "RGBA")


def brick(nt, tc, cols, rows, offset, c1, c2, mortar, size):
    n = nt.nodes.new("ShaderNodeTexBrick")
    nt.links.new(tc.outputs["UV"], n.inputs["Vector"])
    n.offset, n.offset_frequency, n.squash = offset, 2, 1.0
    n.inputs["Scale"].default_value = 1.0
    n.inputs["Brick Width"].default_value = 1.0 / cols
    n.inputs["Row Height"].default_value = 1.0 / rows
    n.inputs["Mortar Size"].default_value = size
    n.inputs["Mortar Smooth"].default_value = 0.2
    n.inputs["Bias"].default_value = 0.0
    n.inputs["Color1"].default_value, n.inputs["Color2"].default_value, n.inputs["Mortar"].default_value = srgb(c1), srgb(c2), srgb(mortar)
    return n


def proc_material(kind):
    m = bpy.data.materials.new("proc_" + kind)
    m.use_nodes = True
    nt = m.node_tree
    nt.nodes.clear()
    if kind == "travertino":  # placas de 1,20 m (2 × 2 por repetição), veio linear e poros
        tc, f = grain(nt, 22, 0.09, 7.0, None, 8, 0.66)
        base = ramp(nt, [(0.28, "#CFC3AC"), (0.5, "#DDD3BF"), (0.72, "#E6DDCB")])
        nt.links.new(f, base.inputs[0])
        _, f2 = grain(nt, 150, 1.2, 0, None, 3, 0.5)
        pores = ramp(nt, [(0.6, "#FFFFFF"), (0.72, "#D8CCB6")])
        nt.links.new(f2, pores.inputs[0])
        col = mix(nt, "MULTIPLY", base.outputs[0], pores.outputs[0])
        b = brick(nt, tc, 2, 2, 0.0, "#FFFFFF", "#F4F0E9", "#B9AE9B", 0.0026)
        col = mix(nt, "MULTIPLY", col, b.outputs["Color"])
    else:  # madeira em tábuas: (tábuas por repetição, cores, largura da junta)
        rows, cols_, a, b_, c, joint = {
            "carvalho": (12, 1, "#B89468", "#CDAC80", "#D9BC92", 0.0022),
            "nogueira": (6, 1, "#4E301C", "#6A4428", "#7C5232", 0.0030),
            "deck": (10, 1, "#7A5232", "#946A44", "#A67C54", 0.0060),
        }[kind]
        tc = nt.nodes.new("ShaderNodeTexCoord")
        bk = brick(nt, tc, cols_, rows, 0.5, "#FFFFFF", "#E4DCD2", "#3A2A1C" if kind != "carvalho" else "#6E5638", joint)
        _, f = grain(nt, 70 if kind != "carvalho" else 110, 0.35, 23.0, bk.outputs["Fac"], 5, 0.6)
        base = ramp(nt, [(0.3, a), (0.5, b_), (0.7, c)])
        nt.links.new(f, base.inputs[0])
        col = mix(nt, "MULTIPLY", base.outputs[0], bk.outputs["Color"])
    em = nt.nodes.new("ShaderNodeEmission")
    nt.links.new(col, em.inputs["Color"])
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    nt.links.new(em.outputs[0], out.inputs["Surface"])
    return m


def setup_cycles(samples):
    sc = bpy.context.scene
    try:
        sc.render.engine = "CYCLES"
    except TypeError as e:
        raise SystemExit(f"Cycles indisponível: {e}")
    prefs = bpy.context.preferences.addons["cycles"].preferences
    for kind in ("OPTIX", "CUDA"):
        try:
            prefs.compute_device_type = kind
            prefs.get_devices()
            gpus = [d for d in prefs.devices if d.type == kind]
            if gpus:
                for d in prefs.devices:
                    d.use = d.type == kind
                sc.cycles.device = "GPU"
                print(f"Cycles na GPU ({kind}): {gpus[0].name}")
                break
        except Exception:
            continue
    else:
        sc.cycles.device = "CPU"
        print("Cycles na CPU (nenhuma GPU OptiX/CUDA)")
    sc.cycles.samples = samples
    sc.cycles.use_denoising = True
    for den in ("OPTIX", "OPENIMAGEDENOISE"):
        try:
            sc.cycles.denoiser = den
            break
        except TypeError:
            continue


def bake_to(obj, img, kind, uv=None):
    """Assa `kind` (EMIT ou AO) do objeto na imagem: um nó de imagem ativo em cada material."""
    sc = bpy.context.scene
    nodes = []
    for slot in obj.material_slots:
        nt = slot.material.node_tree
        n = nt.nodes.new("ShaderNodeTexImage")
        n.image = img
        nt.nodes.active = n
        nodes.append((nt, n))
    if uv:
        obj.data.uv_layers.active = obj.data.uv_layers[uv]
        obj.data.uv_layers[uv].active_render = True
    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    sc.render.bake.margin = 6
    sc.render.bake.use_clear = True
    bpy.ops.object.bake(type=kind)
    for nt, n in nodes:
        nt.nodes.remove(n)
    if uv:
        first = obj.data.uv_layers[0]
        obj.data.uv_layers.active = first
        first.active_render = True


def bake_tiles():
    """As quatro texturas repetíveis, uma vez (ficam em cache)."""
    imgs = {}
    todo = [k for k in TEX_PX if not os.path.exists(os.path.join(CACHE, f"tex_{k}.png"))]
    if todo:
        setup_cycles(24)
        bpy.context.scene.cycles.use_denoising = False
        mesh = bpy.data.meshes.new("tile")
        mesh.from_pydata([(0, 0, 0), (1, 0, 0), (1, 1, 0), (0, 1, 0)], [], [(0, 1, 2, 3)])
        uvl = mesh.uv_layers.new(name="UVMap")
        for i, uv in enumerate([(0, 0), (1, 0), (1, 1), (0, 1)]):
            uvl.data[i].uv = uv
        plane = bpy.data.objects.new("tile", mesh)
        bpy.context.scene.collection.objects.link(plane)
        for k in todo:
            img = bpy.data.images.new("tex_" + k, TEX_PX[k], TEX_PX[k], alpha=False)
            mesh.materials.clear()
            mesh.materials.append(proc_material(k))
            bake_to(plane, img, "EMIT")
            img.filepath_raw = os.path.join(CACHE, f"tex_{k}.png")
            img.file_format = "PNG"
            img.save()
            print("textura assada:", k)
        bpy.data.objects.remove(plane)
    for k in TEX_PX:
        imgs[k] = bpy.data.images.load(os.path.join(CACHE, f"tex_{k}.png"))
        imgs[k].name = k
    return imgs


def ao_group():
    """O grupo que o exportador glTF lê como oclusão (textura de AO no segundo canal de UV)."""
    ng = bpy.data.node_groups.get("glTF Material Output") or bpy.data.node_groups.new("glTF Material Output", "ShaderNodeTree")
    if not any(i.name == "Occlusion" for i in ng.interface.items_tree):
        ng.interface.new_socket(name="Occlusion", in_out="INPUT", socket_type="NodeSocketFloat")
    return ng


def material(name, tiles, ao=None):
    """Material final: textura repetível ou cor lisa; com `ao`, a oclusão assada entra pelo UV 'ao'."""
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    nt = m.node_tree
    bsdf = next(n for n in nt.nodes if n.type == "BSDF_PRINCIPLED")
    if name in tiles:
        tex = nt.nodes.new("ShaderNodeTexImage")
        tex.image = tiles[name]
        nt.links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])
        bsdf.inputs["Roughness"].default_value = {"travertino": 0.5, "carvalho": 0.58, "nogueira": 0.5, "deck": 0.7}[name]
    else:
        col, rough, metal, alpha = FLAT[name]
        bsdf.inputs["Base Color"].default_value = srgb(col)
        bsdf.inputs["Roughness"].default_value = rough
        bsdf.inputs["Metallic"].default_value = metal
        if alpha < 1:
            bsdf.inputs["Alpha"].default_value = alpha
            for attr, val in (("blend_method", "BLEND"), ("surface_render_method", "BLENDED")):
                try:
                    setattr(m, attr, val)
                except (AttributeError, TypeError):
                    pass
        if name == "luz":
            bsdf.inputs["Emission Color"].default_value = srgb(col)
            bsdf.inputs["Emission Strength"].default_value = 1.6
    if ao is not None:
        uv = nt.nodes.new("ShaderNodeUVMap")
        uv.uv_map = "ao"
        tex = nt.nodes.new("ShaderNodeTexImage")
        tex.image = ao
        tex.image.colorspace_settings.name = "Non-Color"
        nt.links.new(uv.outputs[0], tex.inputs["Vector"])
        g = nt.nodes.new("ShaderNodeGroup")
        g.node_tree = ao_group()
        nt.links.new(tex.outputs["Color"], g.inputs["Occlusion"])
    return m


# ---------------------------------------------------------------- geometria

class Geo:
    """Acumula caixas, cilindros e esferas num bmesh, com um material por face."""

    def __init__(self, name):
        self.name, self.bm, self.mats = name, bmesh.new(), []

    def mi(self, mat):
        if mat not in self.mats:
            self.mats.append(mat)
        return self.mats.index(mat)

    def _take(self, verts, mat, smooth=False):
        faces = {f for v in verts for f in v.link_faces}
        for f in faces:
            f.material_index = self.mi(mat)
            f.smooth = smooth
        return faces

    def box(self, x0, y0, z0, x1, y1, z1, mat, bevel=0.0, seg=2):
        x0, x1 = sorted((x0, x1))
        y0, y1 = sorted((y0, y1))
        vs = bmesh.ops.create_cube(self.bm, size=1.0)["verts"]
        for v in vs:
            v.co = Vector((x0 + (v.co.x + 0.5) * (x1 - x0), y0 + (v.co.y + 0.5) * (y1 - y0), z0 + (v.co.z + 0.5) * (z1 - z0)))
        self._take(vs, mat)
        if bevel > 0:
            bevel = min(bevel, 0.45 * min(x1 - x0, y1 - y0, z1 - z0))
            edges = list({e for v in vs for e in v.link_edges})
            res = bmesh.ops.bevel(self.bm, geom=edges, offset=bevel, offset_type="OFFSET", segments=seg, profile=0.5, affect="EDGES", clamp_overlap=True)
            for f in res["faces"]:
                f.material_index = self.mi(mat)
                f.smooth = True

    def cyl(self, cx, cy, z0, z1, r, mat, r2=None, seg=20):
        vs = bmesh.ops.create_cone(self.bm, cap_ends=True, cap_tris=False, segments=seg, radius1=r, radius2=r if r2 is None else r2, depth=z1 - z0)["verts"]
        for v in vs:
            v.co += Vector((cx, cy, (z0 + z1) / 2))
        for f in self._take(vs, mat):
            f.smooth = abs(f.normal.z) < 0.9

    def ball(self, cx, cy, cz, rx, ry, rz, mat, sub=2, jitter=0.0, rnd=None):
        vs = bmesh.ops.create_icosphere(self.bm, subdivisions=sub, radius=1.0)["verts"]
        for v in vs:
            k = 1 + (rnd.uniform(-jitter, jitter) if rnd else 0)
            v.co = Vector((cx + v.co.x * rx * k, cy + v.co.y * ry * k, cz + v.co.z * rz * k))
        self._take(vs, mat, smooth=jitter == 0)

    def quad(self, pts, mat, cache=None):
        vs = []
        for p in pts:
            key = tuple(round(c, 4) for c in p)
            if cache is not None and key in cache:
                vs.append(cache[key])
            else:
                v = self.bm.verts.new(p)
                if cache is not None:
                    cache[key] = v
                vs.append(v)
        f = self.bm.faces.new(vs)
        f.material_index = self.mi(mat)
        return f

    def finish(self, parent, mats, world_uv=False):
        bm = self.bm
        if not bm.faces:
            return None
        bm.normal_update()
        uvl = bm.loops.layers.uv.new("UVMap")
        for f in bm.faces:
            s = TILE.get(self.mats[f.material_index], 1.0)
            n = f.normal
            for lp in f.loops:
                c = lp.vert.co
                if abs(n.z) > 0.5:
                    uv = (c.x / s, c.y / s)
                elif abs(n.x) > 0.5:
                    uv = (c.z / s, c.y / s)  # veio na vertical
                else:
                    uv = (c.z / s, c.x / s)
                lp[uvl].uv = uv if world_uv else (0.5, 0.5)
        mesh = bpy.data.meshes.new(self.name)
        bm.to_mesh(mesh)
        bm.free()
        for name in self.mats:
            mesh.materials.append(mats[name])
        ob = bpy.data.objects.new(self.name, mesh)
        bpy.context.scene.collection.objects.link(ob)
        ob.parent = parent
        return ob


def on_side(room, side, op):
    """O vão `op` está sobre o lado `side` (W, E, S, N) do ambiente?"""
    x0, y0, x1, y1 = room["rect"]
    (ax, ay), (bx, by) = op["a"], op["b"]
    if side in "WE":
        c = x0 if side == "W" else x1
        return abs(ax - c) < E and abs(bx - c) < E and min(ay, by) < y1 - E and max(ay, by) > y0 + E
    c = y0 if side == "S" else y1
    return abs(ay - c) < E and abs(by - c) < E and min(ax, bx) < x1 - E and max(ax, bx) > x0 + E


def free_side(room, ops, order, kinds=("porta", "vao", "vidro")):
    for s in order:
        if not any(o["kind"] in kinds and on_side(room, s, o) for o in ops):
            return s
    return None


def frame(room, side):
    """Sistema local de um lado do ambiente: u corre ao longo da parede, v entra no ambiente.
    Devolve (comprimento, profundidade, função (u0, v0, u1, v1) → (x0, y0, x1, y1))."""
    x0, y0, x1, y1 = room["rect"]
    w, d = x1 - x0, y1 - y0
    if side == "W":
        return d, w, lambda a, b, c, e: (x0 + b, y0 + a, x0 + e, y0 + c)
    if side == "E":
        return d, w, lambda a, b, c, e: (x1 - e, y0 + a, x1 - b, y0 + c)
    if side == "S":
        return w, d, lambda a, b, c, e: (x0 + a, y0 + b, x0 + c, y0 + e)
    return w, d, lambda a, b, c, e: (x0 + a, y1 - e, x0 + c, y1 - b)


def segments(rooms):
    """Linhas de parede (ambientes fechados) e de guarda-corpo (perímetro livre dos abertos)."""
    xs = sorted({v for r in rooms for v in (r["rect"][0], r["rect"][2])})
    ys = sorted({v for r in rooms for v in (r["rect"][1], r["rect"][3])})
    walls, guards = [], []

    def count(rs, axis, c, a, b):
        n = 0
        for r in rs:
            x0, y0, x1, y1 = r["rect"]
            lo, hi, p, q = (x0, x1, y0, y1) if axis == "h" else (y0, y1, x0, x1)
            if (abs(p - c) < E or abs(q - c) < E) and lo <= a + E and hi >= b - E:
                n += 1
        return n

    closed = [r for r in rooms if not r["open"]]
    railed = [r for r in rooms if r["open"] and r["kind"] != "jardim"]
    for axis, cs, ts in (("h", ys, xs), ("v", xs, ys)):
        for c in cs:
            for a, b in zip(ts, ts[1:]):
                n = count(closed, axis, c, a, b)
                if n:
                    walls.append([axis, c, a, b, T_INT if n > 1 else T_EXT])
                elif count(railed, axis, c, a, b) == 1 and count(rooms, axis, c, a, b) == 1:
                    guards.append([axis, c, a, b, 0.03])

    def merge(segs):
        segs.sort(key=lambda s: (s[0], s[1], s[4], s[2]))
        out = []
        for s in segs:
            if out and out[-1][0] == s[0] and abs(out[-1][1] - s[1]) < E and out[-1][4] == s[4] and abs(out[-1][3] - s[2]) < E:
                out[-1][3] = s[3]
            else:
                out.append(list(s))
        return out

    return merge(walls), merge(guards)


def cut_openings(walls, ops):
    """Tira os vãos das linhas de parede. Devolve os trechos (com as pontas marcadas como quina ou corte)."""
    pieces = []
    for axis, c, a, b, t in walls:
        gaps = []
        for o in ops:
            (ax, ay), (bx, by) = o["a"], o["b"]
            if axis == "h" and abs(ay - c) < E and abs(by - c) < E:
                gaps.append((min(ax, bx), max(ax, bx)))
            if axis == "v" and abs(ax - c) < E and abs(bx - c) < E:
                gaps.append((min(ay, by), max(ay, by)))
        cur, cut0 = a, False
        for g0, g1 in sorted(gaps):
            if g1 <= a or g0 >= b:
                continue
            if g0 > cur + E:
                pieces.append((axis, c, cur, g0, t, cut0, True))
            cur, cut0 = max(cur, g1), True
        if cur < b - E:
            pieces.append((axis, c, cur, b, t, cut0, False))
    return pieces


def wall_mesh(geo, pieces):
    """Malha das paredes: os retângulos viram uma grade; cada célula cheia ganha o topo (gesso) e as
    faces laterais que dão para o vazio (parede). Sem faces sobrepostas nas quinas."""
    rects = []
    for axis, c, a, b, t, cut0, cut1 in pieces:
        a2, b2 = a - (0 if cut0 else t / 2), b + (0 if cut1 else t / 2)
        rects.append((a2, c - t / 2, b2, c + t / 2) if axis == "h" else (c - t / 2, a2, c + t / 2, b2))
    xs = sorted({round(v, 4) for r in rects for v in (r[0], r[2])})
    ys = sorted({round(v, 4) for r in rects for v in (r[1], r[3])})
    solid = [[any(r[0] - E < (xs[i] + xs[i + 1]) / 2 < r[2] + E and r[1] - E < (ys[j] + ys[j + 1]) / 2 < r[3] + E for r in rects)
              for j in range(len(ys) - 1)] for i in range(len(xs) - 1)]
    cache = {}
    get = lambda i, j: 0 <= i < len(xs) - 1 and 0 <= j < len(ys) - 1 and solid[i][j]
    for i in range(len(xs) - 1):
        for j in range(len(ys) - 1):
            if not solid[i][j]:
                continue
            x0, x1, y0, y1 = xs[i], xs[i + 1], ys[j], ys[j + 1]
            geo.quad([(x0, y0, CUT), (x1, y0, CUT), (x1, y1, CUT), (x0, y1, CUT)], "gesso", cache)
            if not get(i - 1, j):
                geo.quad([(x0, y1, 0), (x0, y0, 0), (x0, y0, CUT), (x0, y1, CUT)], "parede", cache)
            if not get(i + 1, j):
                geo.quad([(x1, y0, 0), (x1, y1, 0), (x1, y1, CUT), (x1, y0, CUT)], "parede", cache)
            if not get(i, j - 1):
                geo.quad([(x0, y0, 0), (x1, y0, 0), (x1, y0, CUT), (x0, y0, CUT)], "parede", cache)
            if not get(i, j + 1):
                geo.quad([(x1, y1, 0), (x0, y1, 0), (x0, y1, CUT), (x1, y1, CUT)], "parede", cache)


# ---------------------------------------------------------------- mobiliário e marcenaria

def sofa(g, x0, y0, x1, y1, back):
    """Sofá num retângulo; `back`: lado do encosto (W, E, S, N)."""
    g.box(x0, y0, 0.1, x1, y1, 0.4, "linho", 0.05, 3)
    b = 0.24
    bx = {"W": (x0, y0, x0 + b, y1), "E": (x1 - b, y0, x1, y1), "S": (x0, y0, x1, y0 + b), "N": (x0, y1 - b, x1, y1)}[back]
    g.box(bx[0], bx[1], 0.4, bx[2], bx[3], 0.76, "linho", 0.06, 3)
    along_y = back in "WE"
    n = max(1, round(((y1 - y0) if along_y else (x1 - x0)) / 0.85))
    for k in range(n):  # almofadas do assento
        if along_y:
            s = (y1 - y0) / n
            xa, xb = (x0 + b, x1 - 0.04) if back == "W" else (x0 + 0.04, x1 - b)
            g.box(xa, y0 + k * s + 0.03, 0.4, xb, y0 + (k + 1) * s - 0.03, 0.52, "almofada", 0.05, 3)
        else:
            s = (x1 - x0) / n
            ya, yb = (y0 + b, y1 - 0.04) if back == "S" else (y0 + 0.04, y1 - b)
            g.box(x0 + k * s + 0.03, ya, 0.4, x0 + (k + 1) * s - 0.03, yb, 0.52, "almofada", 0.05, 3)


def chair(g, cx, cy, back, mat="madeira"):
    g.box(cx - 0.23, cy - 0.23, 0.42, cx + 0.23, cy + 0.23, 0.48, "linho", 0.02)
    for sx in (-0.21, 0.19):
        g.box(cx + sx, cy - 0.21, 0, cx + sx + 0.03, cy + 0.21, 0.42, mat, 0.008)
    d = {"W": (-0.23, -0.23, -0.19, 0.23), "E": (0.19, -0.23, 0.23, 0.23), "S": (-0.23, -0.23, 0.23, -0.19), "N": (-0.23, 0.19, 0.23, 0.23)}[back]
    g.box(cx + d[0], cy + d[1], 0.48, cx + d[2], cy + d[3], 0.84, mat, 0.015)


def table(g, x0, y0, x1, y1, h=0.74, top="madeira", chairs=True):
    g.box(x0, y0, h - 0.05, x1, y1, h, top, 0.012)
    along_y = (y1 - y0) > (x1 - x0)
    if along_y:
        for y in (y0 + 0.25, y1 - 0.31):
            g.box(x0 + 0.12, y, 0, x1 - 0.12, y + 0.06, h - 0.05, top)
        if chairs:
            n = max(2, int((y1 - y0 - 0.3) / 0.62))
            for k in range(n):
                cy = y0 + (y1 - y0) * (k + 0.5) / n
                chair(g, x0 - 0.2, cy, "W")
                chair(g, x1 + 0.2, cy, "E")
    else:
        for x in (x0 + 0.25, x1 - 0.31):
            g.box(x, y0 + 0.12, 0, x + 0.06, y1 - 0.12, h - 0.05, top)
        if chairs:
            n = max(2, int((x1 - x0 - 0.3) / 0.62))
            for k in range(n):
                cx = x0 + (x1 - x0) * (k + 0.5) / n
                chair(g, cx, y0 - 0.2, "S")
                chair(g, cx, y1 + 0.2, "N")


def olive(g, cx, cy, rnd, h=2.3, pot=True):
    z = 0
    if pot:
        g.ball(cx, cy, 0.24, 0.42, 0.42, 0.3, "pedra", 1, 0.07, rnd)
        z = 0.42
    g.cyl(cx, cy, z, h - 0.5, 0.09, "tronco", 0.05, 8)
    for k in range(7):  # copa: sete volumes facetados em volta do topo do tronco
        a, r = k * 0.9 + rnd.uniform(0, 0.5), rnd.uniform(0.2, 0.62) if k else 0
        s = rnd.uniform(0.44, 0.66)
        g.ball(cx + math.cos(a) * r, cy + math.sin(a) * r, h - 0.35 - rnd.uniform(0, 0.45), s, s, s * 0.72, "folha", 1, 0.14, rnd)


def lounger(g, x0, y0, x1, y1, head):
    g.box(x0, y0, 0.16, x1, y1, 0.24, "cumaru", 0.02)
    g.box(x0 + 0.04, y0 + 0.04, 0.24, x1 - 0.04, y1 - 0.04, 0.32, "linho", 0.03, 3)
    p = {"W": (x0 + 0.06, y0 + 0.1, x0 + 0.42, y1 - 0.1), "E": (x1 - 0.42, y0 + 0.1, x1 - 0.06, y1 - 0.1),
         "S": (x0 + 0.1, y0 + 0.06, x1 - 0.1, y0 + 0.42), "N": (x0 + 0.1, y1 - 0.42, x1 - 0.1, y1 - 0.06)}[head]
    g.box(p[0], p[1], 0.32, p[2], p[3], 0.42, "almofada", 0.045, 3)


def counter(shell, rect, top="travertino", z0=0.0, h=0.9):
    x0, y0, x1, y1 = rect
    shell.box(x0, y0, z0, x1, y1, h - 0.04, "nogueira")
    shell.box(x0 - 0.015, y0 - 0.015, h - 0.04, x1 + 0.015, y1 + 0.015, h, top)


def bed(g, shell, room, side, rnd):
    L, D, f = frame(room, side)
    x0, y0, x1, y1 = room["rect"]
    narrow = D < 3.1
    if narrow:  # suíte estreita: cama de solteiro encostada, ao longo da parede
        r = f(0.9, 0.08, 2.9, 1.0)
        g.box(r[0], r[1], 0.08, r[2], r[3], 0.3, "madeira", 0.02)
        g.box(r[0] + 0.03, r[1] + 0.03, 0.3, r[2] - 0.03, r[3] - 0.03, 0.5, "linho", 0.06, 3)
        p = f(0.98, 0.2, 1.38, 0.88)
        g.box(p[0], p[1], 0.5, p[2], p[3], 0.62, "almofada", 0.05, 3)
        return
    bw = 2.0 if min(L, D) > 5 else 1.8
    u = L / 2
    hb = f(u - bw / 2 - 0.55, 0.0, u + bw / 2 + 0.55, 0.07)
    shell.box(hb[0], hb[1], 0, hb[2], hb[3], CUT - 0.05, "nogueira")  # cabeceira ripada, da altura do corte
    r = f(u - bw / 2, 0.09, u + bw / 2, 2.25)
    g.box(r[0], r[1], 0.08, r[2], r[3], 0.3, "madeira", 0.02)
    m = f(u - bw / 2 + 0.03, 0.12, u + bw / 2 - 0.03, 2.2)
    g.box(m[0], m[1], 0.3, m[2], m[3], 0.54, "linho", 0.07, 3)
    t = f(u - bw / 2 + 0.01, 1.5, u + bw / 2 - 0.01, 2.22)  # manta ao pé
    g.box(t[0], t[1], 0.42, t[2], t[3], 0.56, "almofada", 0.06, 3)
    for s in (-1, 1):
        p = f(u + s * bw / 4 - 0.36, 0.2, u + s * bw / 4 + 0.36, 0.66)
        g.box(p[0], p[1], 0.54, p[2], p[3], 0.68, "almofada", 0.06, 3)
        n = f(u + s * (bw / 2 + 0.33) - 0.24, 0.1, u + s * (bw / 2 + 0.33) + 0.24, 0.52)
        g.box(n[0], n[1], 0.16, n[2], n[3], 0.44, "madeira", 0.015)
        g.ball((n[0] + n[2]) / 2, (n[1] + n[3]) / 2, 0.6, 0.13, 0.13, 0.16, "luz", 2)
    rug = f(u - bw / 2 - 0.7, 0.9, u + bw / 2 + 0.7, 3.1 if D > 3.6 else D - 0.3)
    g.box(rug[0], rug[1], 0.0, rug[2], rug[3], 0.014, "tapete")


def furnish(plan_key, level, li, shell, g, glass, rnd):
    ops = level["ops"]
    for room in level["rooms"]:
        x0, y0, x1, y1 = room["rect"]
        w, d = x1 - x0, y1 - y0
        cx, cy = (x0 + x1) / 2, (y0 + y1) / 2
        kind, name = room["kind"], room["name"]
        if kind == "sala":
            rw, rd = min(4.4, w * 0.42), min(3.3, d * 0.42)
            rx, ry = x0 + 0.9, y0 + 0.8
            g.box(rx, ry, 0, rx + rw, ry + rd, 0.014, "tapete")
            sofa(g, rx + rw - 0.95, ry + 0.25, rx + rw, ry + rd - 0.25, "E")
            sofa(g, rx + 0.5, ry + rd - 0.5, rx + rw - 1.25, ry + rd + 0.42, "N")
            g.box(rx + 1.0, ry + 0.75, 0.0, rx + rw - 1.55, ry + rd - 1.15, 0.3, "madeira", 0.02)  # mesa de centro
            g.ball(rx + 1.5, ry + 1.25, 0.37, 0.16, 0.16, 0.07, "pedra", 1)
            for k in range(2):  # poltronas de frente para o sofá
                ax = rx + 0.25
                ay = ry + 0.45 + k * 1.15
                g.box(ax, ay, 0.1, ax + 0.8, ay + 0.8, 0.4, "almofada", 0.07, 3)
                g.box(ax, ay, 0.4, ax + 0.2, ay + 0.8, 0.7, "almofada", 0.07, 3)
            if d >= 8.5:  # jantar no meio, ao comprido
                tx = x0 + w * 0.2
                table(g, tx, y0 + d * 0.66, tx + 3.0, y0 + d * 0.66 + 1.15)
            else:  # jantar junto à parede leste
                table(g, x1 - 2.55, y0 + 1.0, x1 - 1.4, y0 + 3.8)
            olive(g, x0 + 0.85, y1 - 0.95, rnd, 2.6)
            wall = free_side(room, ops, "ENS")
            if wall:  # painel de nogueira na parede livre
                L, D, f = frame(room, wall)
                p = f(0.5, 0.0, min(L - 0.5, 5.5), 0.06)
                shell.box(p[0], p[1], 0, p[2], p[3], CUT - 0.05, "nogueira")
            if "stair" in level:  # escada em balanço: os degraus até a altura do corte
                sx0, sy0, sx1, sy1 = level["stair"]
                n = int(CUT / 0.17)
                for k in range(n):
                    shell.box(sx0, sy0 + k * 0.3, k * 0.17, sx1, sy0 + (k + 1) * 0.3 + 0.02, (k + 1) * 0.17, "parede")
        elif kind == "cozinha":
            wall = free_side(room, ops, "ENWS") or "E"
            L, D, f = frame(room, wall)
            counter(shell, f(0.35, 0.0, L - 0.35, 0.65))
            col = f(L - 1.25, 0.0, L - 0.35, 0.68)  # torre de fornos e adega, até o corte
            shell.box(col[0], col[1], 0, col[2], col[3], CUT - 0.02, "nogueira")
            il = f(max(1.1, L * 0.2), D * 0.5 - 0.1, min(L - 1.1, L * 0.2 + 3.2), D * 0.5 + 0.95)
            counter(shell, il)
            st = f(max(1.1, L * 0.2) + 0.45, D * 0.5 + 1.35, 0, 0)
            for k in range(3):
                s = f(max(1.1, L * 0.2) + 0.5 + k * 0.75, D * 0.5 + 1.3, 0, 0)
                g.cyl(s[0], s[1], 0.6, 0.66, 0.19, "madeira", seg=16)
                g.cyl(s[0], s[1], 0, 0.6, 0.03, "bronze", seg=8)
            del st
        elif kind == "suite":
            side = free_side(room, ops, "WENS")
            if side is None:  # nenhuma parede livre: cabeceira num painel solto, a cama olha para o vidro
                px = x0 + w * 0.62
                shell.box(px, cy - 2.0, 0, px + 0.1, cy + 2.0, CUT - 0.05, "nogueira")
                bed(g, shell, {"rect": [x0, cy - 2.0, px, cy + 2.0]}, "E", rnd)
                counter(shell, (px + 0.9, cy - 1.6, px + 1.5, cy + 1.6), "nogueira", h=CUT - 0.02)  # closet atrás do painel
            else:
                bed(g, shell, room, side, rnd)
                if name == "suite":  # closet na suíte master, numa parede sem vão
                    cw = free_side(room, ops, [s for s in "NESW" if s != side], ("vidro",))
                    if cw:
                        L, D, f = frame(room, cw)
                        taken = [o for o in ops if o["kind"] != "vidro" and on_side(room, cw, o)]
                        r = f(L - 3.0, 0.0, L - 0.3, 0.62)
                        if not any(on_side({"rect": [min(r[0], r[2]) - 0.3, min(r[1], r[3]) - 0.3, max(r[0], r[2]) + 0.3, max(r[1], r[3]) + 0.3]}, cw, o) for o in taken):
                            shell.box(r[0], r[1], 0, r[2], r[3], CUT - 0.02, "nogueira")
                    g.box(x1 - 1.5, y0 + 0.7, 0.1, x1 - 0.7, y0 + 1.5, 0.42, "almofada", 0.09, 3)  # poltrona
                    g.box(x1 - 1.5, y0 + 0.7, 0.42, x1 - 0.7, y0 + 0.92, 0.72, "almofada", 0.08, 3)
        elif kind == "banho":
            wall = free_side(room, ops, "NEWS") or "N"
            L, D, f = frame(room, wall)
            big = w * d > 14
            v = f(0.35, 0.0, min(L - 0.35, 3.2 if big else 1.7), 0.52)
            counter(shell, v, z0=0.28, h=0.86)
            nb = 2 if big else 1
            for k in range(nb):
                u0 = 0.35 + (min(L - 0.35, 3.2 if big else 1.7) - 0.35) * (k + 0.5) / nb
                b = f(u0 - 0.26, 0.1, u0 + 0.26, 0.44)
                shell.box(b[0], b[1], 0.86, b[2], b[3], 0.94, "louca", 0.035, 3)
            if big:  # banheira de pedra solta, junto ao vidro, e o box
                gw = free_side(room, [o for o in ops if o["kind"] == "vidro"], "EWSN", ("vidro",))
                tub_side = next((s for s in "ESWN" if any(o["kind"] == "vidro" and on_side(room, s, o) for o in ops)), "E")
                L2, D2, f2 = frame(room, tub_side)
                t = f2(L2 / 2 - 0.9, 0.45, L2 / 2 + 0.9, 1.3)
                g.box(t[0], t[1], 0.0, t[2], t[3], 0.58, "pedra", 0.38, 6)
                g.box(t[0] + 0.14, t[1] + 0.14, 0.5, t[2] - 0.14, t[3] - 0.14, 0.585, "agua", 0.26, 5)
                del gw
                opp = {"N": "S", "S": "N", "E": "W", "W": "E"}[wall]
                L3, D3, f3 = frame(room, opp)
                s0 = f3(0.0, 0.0, 1.7, 1.25)
                glass.box(*f3(1.7, 0.0, 1.73, 1.25)[:2], 0, *f3(1.7, 0.0, 1.73, 1.25)[2:], CUT, "vidro")
                shell.box(s0[0], s0[1], 0.0, s0[2], s0[3], 0.02, "travertino")
            t = f(L - 0.75, 0.08, L - 0.37, 0.66)
            g.box(t[0], t[1], 0, t[2], t[3], 0.4, "louca", 0.09, 3)
        elif kind == "lavabo":
            L, D, f = frame(room, "N" if d > w else "E")
            v = f(0.15, 0.0, L - 0.15, 0.4)
            counter(shell, v, z0=0.3, h=0.86)
            t = frame(room, "W")[2](d - 1.1, 0.5, d - 0.72, 1.08) if d > w else None
            if t:
                g.box(t[0], t[1], 0, t[2], t[3], 0.4, "louca", 0.09, 3)
        elif kind == "servico":
            counter(shell, (x0 + 0.1, y1 - 0.62, x1 - 0.1, y1 - 0.02), "nogueira")
            g.box(x0 + 0.18, y0 + 0.7, 0, x0 + 0.78, y0 + 1.3, 0.85, "louca", 0.03)
        elif kind == "hall":
            g.box(cx - 0.7, y0 + 0.1, 0.5, cx + 0.7, y0 + 0.42, 0.56, "madeira", 0.012)
            g.box(cx - 0.6, y0 + 0.16, 0, cx - 0.54, y0 + 0.36, 0.5, "bronze")
            g.box(cx + 0.54, y0 + 0.16, 0, cx + 0.6, y0 + 0.36, 0.5, "bronze")
            g.ball(cx + 0.3, y0 + 0.26, 0.68, 0.11, 0.11, 0.13, "pedra", 1)
        elif kind == "circulacao":
            lw = (y1 - y0) if w > d else (x1 - x0)
            if w > d:
                g.box(x0 + 0.8, cy - lw * 0.26, 0, x1 - 0.8, cy + lw * 0.26, 0.012, "tapete")
            else:
                g.box(cx - lw * 0.26, y0 + 0.8, 0, cx + lw * 0.26, y1 - 0.8, 0.012, "tapete")
        elif kind == "terraco":
            olive(g, cx, y0 + 0.9, rnd, 2.4)
            olive(g, cx, y1 - 0.9, rnd, 2.7)
            sx = x1 - 1.15
            sofa(g, sx, y0 + d * 0.16, sx + 0.9, y0 + d * 0.16 + 2.6, "E")  # estar externo, de costas para a casa
            g.cyl(sx - 0.6, y0 + d * 0.16 + 1.3, 0, 0.36, 0.36, "pedra", 0.3, 16)
            if w >= 3.4:
                table(g, cx - 0.5, y0 + d * 0.58, cx + 0.55, y0 + d * 0.58 + 2.3, top="cumaru")
            else:
                for k in range(2):
                    lounger(g, x0 + 0.45, y0 + d * 0.58 + k * 0.95, x0 + 2.35, y0 + d * 0.58 + 0.7 + k * 0.95, "E")
        elif kind == "jardim":
            for k, (fx, fy) in enumerate([(0.25, 0.2), (0.62, 0.52), (0.22, 0.82)]):
                olive(g, x0 + w * fx, y0 + d * fy, rnd, 3.0 + 0.4 * k, pot=False)
            for k in range(7):  # caminho de pedra até o terraço
                px = x1 - 0.9 - k * 1.2
                g.box(px - 0.42, cy - 0.5 + 0.18 * math.sin(k * 1.7), 0, px + 0.42, cy + 0.4 + 0.18 * math.sin(k * 1.7), 0.03, "pedra", 0.012)
            g.box(x0 + w * 0.5, y0 + 1.0, 0, x0 + w * 0.5 + 3.6, y0 + 3.4, 0.05, "cumaru")  # deck de estar
            for k in range(2):
                lounger(g, x0 + w * 0.5 + 0.4 + k * 1.5, y0 + 1.25, x0 + w * 0.5 + 1.1 + k * 1.5, y0 + 3.15, "S")
            for (a, b, c, e) in ((x0, y0, x0 + 0.5, y1), (x0, y0, x1, y0 + 0.5), (x0, y1 - 0.5, x1, y1)):  # sebe no limite
                shell.box(a, b, 0, c, e, 0.95, "sebe")
            for k in range(6):
                g.ball(x0 + 1.3 + rnd.uniform(0, 1.2), y0 + 1.5 + k * (d - 3) / 5, 0.32, 0.45, 0.45, 0.36, "folha", 1, 0.14, rnd)
        elif kind == "solario":
            for k in range(4):
                lounger(g, x0 + 0.9 + k * 1.15, y1 - 2.7, x0 + 1.6 + k * 1.15, y1 - 0.8, "N")
            olive(g, x1 - 1.0, y0 + 0.9, rnd, 2.3)
            sofa(g, x0 + 5.9, y1 - 1.7, x0 + 8.3, y1 - 0.8, "N")
            g.cyl(x0 + 7.1, y1 - 2.4, 0, 0.34, 0.4, "pedra", 0.34, 16)
        elif kind == "piscina":
            px0, py0, px1, py1 = level["pool"]
            b = 0.32  # borda em travertino e a lâmina d'água
            for r in ((px0 - b, py0 - b, px1 + b, py0), (px0 - b, py1, px1 + b, py1 + b), (px0 - b, py0, px0, py1), (px1, py0, px1 + b, py1)):
                shell.box(r[0], r[1], 0, r[2], r[3], 0.14, "travertino")
            shell.box(px0, py0, 0, px1, py1, 0.09, "agua")
            for k in range(3):
                lounger(g, px0 + 0.4 + k * 1.2, y0 + 0.25, px0 + 1.1 + k * 1.2, py0 - b - 0.1 if py0 - b - 0.1 - (y0 + 0.25) > 1.2 else y0 + 0.9, "S")
            olive(g, x1 - 0.75, y1 - 0.8, rnd, 2.2)
        elif kind == "mezanino":
            g.box(x0 + 1.2, y0 + 1.6, 0, x0 + 4.6, y0 + 4.6, 0.014, "tapete")
            sofa(g, x0 + 1.6, y0 + 3.6, x0 + 4.2, y0 + 4.5, "N")
            g.box(x0 + 2.2, y0 + 2.2, 0, x0 + 3.6, y0 + 3.0, 0.3, "madeira", 0.02)
            shell.box(x1 - 0.42, y0 + 0.8, 0, x1 - 0.02, y0 + 4.8 if False else y0 + 0.82, CUT - 0.05, "nogueira")
            counter(shell, (x0 + 0.5, y0 + 0.12, x0 + 3.5, y0 + 0.52), "nogueira", h=0.8)  # aparador com livros


# ---------------------------------------------------------------- tipologia → cena

def build(key, tiles):
    plan = PLANS[key]
    rnd = random.Random(7)
    levels = []
    for li, level in enumerate(plan["levels"]):
        root = bpy.data.objects.new(f"nivel{li}", None)
        bpy.context.scene.collection.objects.link(root)
        root.location.z = level["z"]
        shell, glass, furn = Geo("casca"), Geo("vidros"), Geo("mobilia")
        rooms, ops = level["rooms"], level["ops"]
        for r in rooms:
            x0, y0, x1, y1 = r["rect"]
            shell.quad([(x0, y0, 0), (x1, y0, 0), (x1, y1, 0), (x0, y1, 0)], r["floor"])
            shell.box(x0, y0, -0.22, x1, y1, -0.02, "gesso")  # laje (2 cm abaixo do piso: com a malha comprimida, 1 mm de folga fazia as duas faces disputarem a frente)
            amb = bpy.data.objects.new("amb_" + r["name"], None)
            bpy.context.scene.collection.objects.link(amb)
            amb.parent = root
            amb.location = ((x0 + x1) / 2, (y0 + y1) / 2, 0)
            amb["label"], amb["area"], amb["kind"], amb["rect"] = r["label"], r["area"], r["kind"], r["rect"]
        walls, guards = segments(rooms)
        wall_mesh(shell, cut_openings(walls, ops))
        for axis, c, a, b, t in guards:  # guarda-corpo de vidro de 1,10 m, com um perfil de bronze embaixo
            r = (a, c - t / 2, b, c + t / 2) if axis == "h" else (c - t / 2, a, c + t / 2, b)
            glass.box(r[0], r[1], 0.05, r[2], r[3], 1.1, "vidro")
            shell.box(r[0] - 0.01, r[1] - 0.01, 0, r[2] + 0.01, r[3] + 0.01, 0.05, "bronze")
        for o in ops:
            if o["kind"] != "vidro":
                continue
            (ax, ay), (bx, by) = o["a"], o["b"]
            horiz = abs(ay - by) < E
            r = (min(ax, bx), ay - 0.02, max(ax, bx), ay + 0.02) if horiz else (ax - 0.02, min(ay, by), ax + 0.02, max(ay, by))
            glass.box(r[0], r[1], 0.04, r[2], r[3], CUT, "vidro")
            s = (r[0], r[1] - 0.09, r[2], r[3] + 0.09) if horiz else (r[0] - 0.09, r[1], r[2] + 0.09, r[3])
            shell.box(s[0], s[1], 0, s[2], s[3], 0.04, "bronze")  # soleira do caixilho
            n = max(1, round(((r[2] - r[0]) if horiz else (r[3] - r[1])) / 1.5))  # montantes
            for k in range(n + 1):
                if horiz:
                    x = r[0] + (r[2] - r[0]) * k / n
                    shell.box(x - 0.025, ay - 0.045, 0.04, x + 0.025, ay + 0.045, CUT, "bronze")
                else:
                    y = r[1] + (r[3] - r[1]) * k / n
                    shell.box(ax - 0.045, y - 0.025, 0.04, ax + 0.045, y + 0.025, CUT, "bronze")
        furnish(key, level, li, shell, furn, glass, rnd)
        levels.append((root, shell, glass, furn))

    used = sorted({m for _, s, gl, f in levels for geo in (s, gl, f) for m in geo.mats})
    objs = []
    for li, (root, shell, glass, furn) in enumerate(levels):
        ao = bpy.data.images.new(f"ao_{key}_{li}", 1024, 1024, alpha=False)
        mats_shell = {m: material(m, tiles, ao) for m in shell.mats}
        mats_free = {m: bpy.data.materials.get(m + "_livre") or material(m, tiles) for m in used}
        for m, mat in mats_free.items():
            mat.name = m + "_livre"
        for m, mat in mats_shell.items():
            mat.name = f"{m}_{li}" if len(levels) > 1 else m
        so = shell.finish(root, mats_shell, world_uv=True)
        go = glass.finish(root, mats_free)
        fo = furn.finish(root, mats_free)
        # segundo canal de UV da casca, para a oclusão
        so.data.uv_layers.new(name="ao")
        so.data.uv_layers.active = so.data.uv_layers["ao"]
        bpy.ops.object.select_all(action="DESELECT")
        so.select_set(True)
        bpy.context.view_layer.objects.active = so
        bpy.ops.object.mode_set(mode="EDIT")
        bpy.ops.mesh.select_all(action="SELECT")
        bpy.ops.uv.smart_project(angle_limit=math.radians(66), island_margin=0.004)
        bpy.ops.object.mode_set(mode="OBJECT")
        so.data.uv_layers.active = so.data.uv_layers[0]
        objs.append((root, so, go, fo, ao))

    # oclusão: cada nível sozinho (o de cima não escurece o de baixo), sem a mobília solta
    setup_cycles(96)
    for root, so, go, fo, ao in objs:
        for r2, s2, g2, f2, _ in objs:
            for o in (s2, g2, f2):
                if o:
                    o.hide_render = not (o is so)
        bake_to(so, ao, "AO", uv="ao")
        ao.filepath_raw = os.path.join(CACHE, f"ao_{key}_{objs.index((root, so, go, fo, ao))}.png")
        ao.file_format = "PNG"
        ao.save()
    for _, s2, g2, f2, _ in objs:
        for o in (s2, g2, f2):
            if o:
                o.hide_render = False
    return objs


def export(key):
    path = os.path.join(CACHE, f"{key}.glb")
    kw = dict(filepath=path, export_format="GLB", export_apply=True, export_extras=True, export_yup=True, export_cameras=False, export_lights=False,
              export_animations=False, export_image_format="WEBP", export_image_quality=82, export_meshopt_compression_enable=True)
    try:
        bpy.ops.export_scene.gltf(**kw)
    except TypeError as e:
        raise SystemExit(f"opções do exportador glTF mudaram: {e}")
    print(f"{key}.glb: {os.path.getsize(path) / 1e6:.2f} MB")


def poster(key, objs):
    """Poster no Cycles: 3/4 a partir do sudoeste, sol do fim da tarde; na Cobertura, o corte explodido."""
    sc = bpy.context.scene
    setup_cycles(SAMPLES)
    lift = []
    if len(objs) > 1:
        for root, *_ in objs[1:]:
            lift.append((root, root.location.copy()))
            root.location.z += 4.2
            root.location.x += 3.0
    pts = [o.matrix_world @ Vector(c) for root, so, *_ in objs for o in (so,) for c in o.bound_box]
    bpy.context.view_layer.update()
    pts = [o.matrix_world @ Vector(c) for root, so, *_ in objs for o in (so,) for c in o.bound_box]
    lo = Vector((min(p.x for p in pts), min(p.y for p in pts), min(p.z for p in pts)))
    hi = Vector((max(p.x for p in pts), max(p.y for p in pts), max(p.z for p in pts)))
    c = (lo + hi) / 2
    c.z = lo.z + (hi.z - lo.z) * 0.35
    rad = (hi - lo).length / 2
    ground = bpy.data.meshes.new("chao")
    s = 400
    ground.from_pydata([(-s, -s, lo.z - 0.002), (s, -s, lo.z - 0.002), (s, s, lo.z - 0.002), (-s, s, lo.z - 0.002)], [], [(0, 1, 2, 3)])
    gm = bpy.data.materials.new("chao")
    gm.use_nodes = True
    b = next(n for n in gm.node_tree.nodes if n.type == "BSDF_PRINCIPLED")
    b.inputs["Base Color"].default_value = srgb("#D9D5CD")
    b.inputs["Roughness"].default_value = 1.0
    ground.materials.append(gm)
    go = bpy.data.objects.new("chao", ground)
    sc.collection.objects.link(go)
    cam_d = bpy.data.cameras.new("cam")
    cam_d.lens = 62
    cam = bpy.data.objects.new("cam", cam_d)
    sc.collection.objects.link(cam)
    d = Vector((-0.62, -1.0, 0.98)).normalized()
    cam.location = c + d * rad * 3.9
    cam.rotation_euler = (c - cam.location).to_track_quat("-Z", "Y").to_euler()
    sc.camera = cam
    sun_d = bpy.data.lights.new("sol", "SUN")
    sun_d.energy, sun_d.angle, sun_d.color = 2.7, math.radians(2.6), (1.0, 0.87, 0.7)
    sun = bpy.data.objects.new("sol", sun_d)
    sc.collection.objects.link(sun)
    sun.rotation_euler = (math.radians(54), 0, math.radians(-68))  # do oeste-sudoeste, a ~36° de altura
    w = bpy.data.worlds.new("mundo")
    w.use_nodes = True
    bg = next(n for n in w.node_tree.nodes if n.type == "BACKGROUND")
    bg.inputs[0].default_value = (0.86, 0.87, 0.9, 1)
    bg.inputs[1].default_value = 0.5
    sc.world = w
    sc.render.resolution_x, sc.render.resolution_y, sc.render.resolution_percentage = 2400, 1500, 100
    sc.render.film_transparent = False
    for vt in ("Standard",):
        try:
            sc.view_settings.view_transform = vt
        except TypeError:
            pass
    sc.render.image_settings.file_format = "PNG"
    sc.render.filepath = os.path.join(CACHE, f"{key}.png")
    bpy.ops.render.render(write_still=True)
    print(f"poster: {sc.render.filepath}")
    bpy.ops.wm.save_as_mainfile(filepath=os.path.join(CACHE, f"{key}.blend"))
    for o in (go, cam, sun):
        bpy.data.objects.remove(o)
    for root, loc in lift:
        root.location = loc


def main():
    for key in NAMES:
        bpy.ops.wm.read_factory_settings(use_empty=True)
        tiles = bake_tiles()
        objs = build(key, tiles)
        export(key)
        if RENDER:
            poster(key, objs)


main()
