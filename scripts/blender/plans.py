# Plantas das três tipologias, em metros (x cresce para o leste, y para o norte; a fachada principal, com o
# terraço, olha para o poente, x mínimo). É a fonte única: o Blender modela a partir daqui
# (scripts/blender/build_plans.py) e o site lê src/plans.json (minimapa, rótulos, áreas e hotspots).
#
# Cada nível tem AMBIENTES retangulares [x0, y0, x1, y1] e VÃOS sobre as linhas de parede:
#   porta  passagem de 0,9 m;  vao  abertura larga, sem folha;  vidro  caixilho do piso ao corte
# Ambientes abertos (terraço, jardim, deck) não ganham parede: o perímetro livre vira guarda-corpo de vidro.
# As áreas somam a área privativa que o site anuncia: Garden 410 m² (+ jardim de 180 m²), Tipo 286 m²,
# Cobertura 640 m² em dois níveis (a piscina e o deck ficam no terraço do 19º, como na fachada).
# Uso: python scripts/blender/plans.py   (grava src/plans.json)
import json
import os

FLOOR = {  # piso de cada tipo de ambiente
    "sala": "travertino", "cozinha": "travertino", "hall": "travertino", "lavabo": "travertino", "servico": "travertino",
    "banho": "travertino", "terraco": "deck", "solario": "deck", "piscina": "deck", "jardim": "grama",
    "suite": "carvalho", "circulacao": "carvalho", "mezanino": "carvalho",
}
OPEN = {"terraco", "solario", "piscina", "jardim"}
LABEL = {
    "sala": "Sala de estar e jantar", "cozinha": "Cozinha", "hall": "Hall social", "lavabo": "Lavabo", "servico": "Área de serviço",
    "suite": "Suíte master", "banho": "Banho master", "circulacao": "Circulação", "terraco": "Terraço", "jardim": "Jardim privativo",
    "mezanino": "Mezanino", "piscina": "Piscina e deck", "solario": "Solário",
}


def room(name, x0, y0, x1, y1, kind=None, label=None):
    kind = kind or name
    return {"name": name, "kind": kind, "label": label or LABEL[kind], "rect": [x0, y0, x1, y1],
            "area": round((x1 - x0) * (y1 - y0), 1), "floor": FLOOR[kind], "open": kind in OPEN}


def op(kind, x0, y0, x1, y1):
    return {"kind": kind, "a": [x0, y0], "b": [x1, y1]}


def door_h(x, y, w=0.9):  # porta numa parede horizontal (y fixo)
    return op("porta", x, y, x + w, y)


def door_v(x, y, w=0.9):  # porta numa parede vertical (x fixo)
    return op("porta", x, y, x, y + w)


def wing(W, D, t, xs, ys, garden=0.0):
    """Meio pavimento (Garden e Tipo): terraço no poente, social no meio, ala íntima no nascente.
    t: profundidade do terraço · xs: (fim do social, banhos 2/3, suíte 3, suíte 4) · ys: (sala|cozinha,
    hall|lavabo, suíte master|circulação, circulação|suítes, banho 2|banho 3, suíte 4|banho 4)"""
    xs_, xb, x3, x4 = xs
    yk, yl, ym, yc, yb, y4 = ys
    xh = xs_ - 3.0  # hall, lavabo e serviço ocupam os últimos 3 m do social
    xm = (xs_ + W) / 2 + 1.0  # suíte master | banho master
    rooms = [
        room("terraco", 0, 0, t, D),
        room("sala", t, 0, xs_, yk),
        room("cozinha", t, yk, xh, D),
        room("hall", xh, yk, xs_, yl),
        room("lavabo", xh, yl, xh + 1.5, D),
        room("servico", xh + 1.5, yl, xs_, D),
        room("suite", xs_, 0, xm, ym),
        room("banho", xm, 0, W, ym),
        room("circulacao", xs_, ym, W, yc),
        room("suite2", xs_, yc, xb, D, "suite", "Suíte 2"),
        room("banho2", xb, yc, x3, yb, "banho", "Banho 2"),
        room("banho3", xb, yb, x3, D, "banho", "Banho 3"),
        room("suite3", x3, yc, x4, D, "suite", "Suíte 3"),
        room("suite4", x4, yc, W, y4, "suite", "Suíte 4"),
        room("banho4", x4, y4, W, D, "banho", "Banho 4"),
    ]
    ops = [
        op("vidro", t, 0.5, t, yk - 0.4), op("vidro", t, yk + 0.5, t, D - 0.5),  # sala e cozinha para o terraço
        op("vao", t + 1.2, yk, xh - 1.2, yk),  # sala | cozinha
        op("vao", xh + 0.5, yk, xs_ - 0.5, yk),  # sala | hall
        door_h(xh + 0.3, yl), door_h(xh + 1.8, yl),  # lavabo e serviço
        door_v(xs_, ym + (yc - ym - 0.9) / 2),  # sala | circulação
        door_h(xs_ + 1.2, ym), door_v(xm, ym / 2 - 0.45),  # suíte master e o banho dela
        door_h(xs_ + 1.2, yc), door_v(xb, yc + 1.0),  # suíte 2 e banho 2
        door_h(x3 + 1.0, yc), door_v(x3, yb + 1.0),  # suíte 3 e banho 3
        door_h(x4 + 0.8, yc), door_h(x4 + 0.8, y4),  # suíte 4 e banho 4
        op("vidro", t + 0.8, 0, xs_ - 0.8, 0),  # sala, face sul
        op("vidro", xs_ + 0.8, 0, xm - 0.8, 0), op("vidro", W, 1.0, W, ym - 1.0),  # suíte master e banho
        op("vidro", t + 0.8, D, xh - 0.8, D),  # cozinha, face norte
        op("vidro", xs_ + 0.7, D, xb - 0.7, D), op("vidro", x3 + 0.7, D, x4 - 0.7, D),  # suítes 2 e 3
        op("vidro", W, yc + 0.6, W, y4 - 0.6),  # suíte 4
    ]
    if garden:
        rooms.insert(0, room("jardim", -garden, 0, 0, D))
    return {"rooms": rooms, "ops": ops}


GARDEN = wing(25, 16.4, 3.5, (13, 16.8, 18.8, 22.4), (9, 13, 6.5, 8.2, 12.3, 13), garden=11)
TIPO = wing(22, 13, 3, (11, 14.2, 16, 19.2), (7.5, 10.5, 5.5, 7, 10, 10.8))

COB_0 = {  # 19º: social com pé-direito duplo, quatro suítes e, à frente do terraço, a piscina com o deck
    "rooms": [
        room("piscina", -4, 1, 0, 14),
        room("terraco", 0, 0, 4, 14),
        room("sala", 4, 0, 14, 9, label="Sala, pé-direito de 7,40\u00a0m"),
        room("cozinha", 4, 9, 11, 14),
        room("hall", 11, 9, 14, 12),
        room("lavabo", 11, 12, 12.5, 14),
        room("servico", 12.5, 12, 14, 14),
        room("circulacao", 14, 6, 28, 7.6),
        room("suite2", 14, 0, 19, 6, "suite", "Suíte 2"),
        room("banho2", 19, 0, 21.5, 6, "banho", "Banho 2"),
        room("suite3", 21.5, 0, 26, 6, "suite", "Suíte 3"),
        room("banho3", 26, 0, 28, 6, "banho", "Banho 3"),
        room("suite4", 14, 7.6, 19, 14, "suite", "Suíte 4"),
        room("banho4", 19, 7.6, 21.5, 14, "banho", "Banho 4"),
        room("suite5", 21.5, 7.6, 26, 14, "suite", "Suíte 5"),
        room("banho5", 26, 7.6, 28, 14, "banho", "Banho 5"),
    ],
    "ops": [
        op("vidro", 4, 0.5, 4, 8.6), op("vidro", 4, 9.5, 4, 13.5),
        op("vao", 5.2, 9, 9.8, 9), op("vao", 11.5, 9, 13.5, 9),
        door_h(11.3, 12), door_h(12.8, 12),
        door_v(14, 6.35),
        door_h(15.2, 6), door_v(19, 2.5), door_h(22.5, 6), door_v(26, 2.5),
        door_h(15.2, 7.6), door_v(19, 10.5), door_h(22.5, 7.6), door_v(26, 10.5),
        op("vidro", 4.8, 0, 13.2, 0),
        op("vidro", 14.8, 0, 18.2, 0), op("vidro", 22.3, 0, 25.2, 0),
        op("vidro", 4.8, 14, 10.2, 14), op("vidro", 14.8, 14, 18.2, 14), op("vidro", 22.3, 14, 25.2, 14),
    ],
    "stair": [12.6, 1.2, 13.6, 7.2],  # escada da sala, encostada na parede leste
    "pool": [-3.6, 3.6, -1.0, 12.2],  # raia na borda do terraço, de frente para o poente
}
COB_1 = {  # 20º: o volume de vidro, com a suíte master e um estar sobre a cidade
    "rooms": [
        room("suite", 14, 0, 22, 7.25),
        room("banho", 22, 0, 28, 7.25),
        room("mezanino", 14, 7.25, 28, 14, label="Estar íntimo"),
    ],
    "ops": [
        op("vidro", 14, 0.4, 14, 6.9),  # a suíte olha para o vazio da sala e o poente
        op("vidro", 14, 7.6, 14, 13.6),  # o estar, sobre a sala e a cozinha
        door_h(15.5, 7.25), door_v(22, 3.0),
        op("vidro", 14.8, 0, 21.2, 0), op("vidro", 28, 1.2, 28, 6.0),
        op("vidro", 14.8, 14, 27.2, 14), op("vidro", 28, 7.9, 28, 13.4),
    ],
    "void": [4, 0, 14, 8.8],  # vazio sobre a sala
}

PLANS = {
    "garden": {"name": "Garden", "levels": [{"label": "1º pavimento", "z": 0.0, **GARDEN}]},
    "tipo": {"name": "Tipo", "levels": [{"label": "Pavimento tipo", "z": 0.0, **TIPO}]},
    "cobertura": {"name": "Cobertura duplex", "levels": [{"label": "19º · inferior", "z": 0.0, **COB_0}, {"label": "20º · superior", "z": 3.7, **COB_1}]},
}
EXPECT = {"garden": 410.0, "tipo": 286.0, "cobertura": 640.0}


def private_area(plan):
    return round(sum(r["area"] for lv in plan["levels"] for r in lv["rooms"] if r["kind"] != "jardim"), 1)


if __name__ == "__main__":
    for k, p in PLANS.items():
        a = private_area(p)
        assert abs(a - EXPECT[k]) < 0.5, (k, a)
        print(f"{k}: {a} m² privativos, {sum(len(lv['rooms']) for lv in p['levels'])} ambientes")
    out = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "src", "plans.json")
    json.dump(PLANS, open(out, "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))
