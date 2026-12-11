import gsap from 'gsap'
import type { Ctx } from '../main'
import { seg, type Film } from '../film'
import gen from '../generated.json'
import { at } from '../timeline'
import { lines } from './hero'
import { suggestTipo } from '../visit'
import { bronzeRim, innerShadow, recede } from './aperture'

// Pavimentos: o filme fica parado no keyframe 02 (a torre inteira, nítida) e o seletor Garden / Tipo /
// Cobertura acende a faixa dos andares na torre. O scroll passa pelos três estados; as abas levam o
// scroll até o estado (uma fonte de verdade só). Depois o drone se aproxima (c2 1→30) com a faixa da
// cobertura presa à torre (rastreio em scripts/track.py) e vem a T2, "o pavimento se abre": a faixa
// cresce até a tela cheia mostrando a cobertura de perto (c2 44+). Os quadros c2 31–43 (a torre se
// dissolvendo numa cobertura de outro desenho) nunca entram.
const T = seg('tower')
const A = seg('approach')
const PH = seg('penthouse')
const P = at('pavimentos')
const KF = T.to // quadro do keyframe 02
const APPROACH = { from: 340, to: 390 }
const T2 = { from: APPROACH.to, to: P.to }
const T2_FRAMES = 6

// Torre no keyframe 02, em unidades lógicas (1280 × 720), medida no still de 2720 px:
// as bordas das lajes vão de x 577 a 908; a laje de baixo da cobertura (19º) está em y 173 e os andares
// tipo descem a cada 36,5 (o 4º é o último inteiro no quadro; do 3º para baixo fica fora). O andar
// aceso do tipo é o 11º: no celular em pé ele fica acima da gaveta.
const TOWER = { x0: 577, x1: 908 }
const COVER = { y0: 46, y1: 174 }
const floorTop = (n: number) => 173 + (18 - n) * 36.5

type Typo = 'garden' | 'tipo' | 'cobertura'
const STATES: { key: Typo; from: number; to: number; at: number }[] = [
  { key: 'garden', from: -Infinity, to: 276, at: 260 },
  { key: 'tipo', from: 276, to: 308, at: 292 },
  { key: 'cobertura', from: 308, to: Infinity, at: 326 },
]
const DATA: Record<Typo, { name: string; floor: string; area: string; suites: string; units: string; view: string; floors: number[]; tag: [string, string]; plancap: string }> = {
  garden: {
    name: 'Garden',
    floor: '1º pavimento, com jardim',
    area: '410\u00A0m²',
    suites: '4',
    units: '2 no andar',
    view: 'Jardim privativo de 180\u00A0m²',
    floors: [1],
    tag: ['1º', 'pavimento garden'],
    plancap: 'Planta esquemática do garden, sem escala.',
  },
  tipo: {
    name: 'Tipo',
    floor: '2º ao 18º pavimento',
    area: '286\u00A0m²',
    suites: '4',
    units: '2 por andar',
    view: 'Poente livre a partir do 8º',
    floors: Array.from({ length: 17 }, (_, i) => i + 2),
    tag: ['11º', 'um dos 17 andares tipo'],
    plancap: 'Planta esquemática do tipo, sem escala.',
  },
  cobertura: {
    name: 'Cobertura',
    floor: '19º e 20º pavimentos, duplex',
    area: '640\u00A0m²',
    suites: '5',
    units: '1 unidade',
    view: 'A cidade inteira, no poente',
    floors: [19, 20],
    tag: ['19º e 20º', 'cobertura duplex'],
    plancap: 'Planta esquemática do pavimento inferior da cobertura, sem escala.',
  },
}
// Plantas esquemáticas (viewBox 240 × 160): paredes, portas e o nome de cada ambiente.
const W = (d: string) => `<path class="pl-wall" d="${d}"/>`
const D = (d: string) => `<path class="pl-door" d="${d}"/>`
const L = (x: number, y: number, t: string) => `<text x="${x}" y="${y}">${t}</text>`
const PLANS: Record<Typo, string> = {
  garden:
    `<path class="pl-garden" d="M164 8H232V152H164Z"/>` +
    W('M8 8H164V152H8Z M8 72H70M94 72H164M70 8V48M70 96V152M118 72V152M118 8V40') +
    D('M70 48A24 24 0 0 1 94 72M118 40A18 18 0 0 0 100 58') +
    L(22, 116, 'Estar') + L(124, 116, 'Suítes') + L(22, 40, 'Cozinha') + L(80, 28, 'Jantar') + L(176, 84, 'Jardim'),
  tipo:
    W('M8 8H232V152H8Z M8 70H96M120 70H232M96 8V46M96 94V152M160 70V152M160 8V38M196 70V152') +
    D('M96 46A24 24 0 0 1 120 70M160 38A18 18 0 0 0 142 56') +
    `<path class="pl-terrace" d="M8 152H232"/>` +
    L(30, 116, 'Estar') + L(116, 116, 'Suíte') + L(166, 116, 'Suíte') + L(202, 116, 'Suíte') + L(28, 40, 'Jantar') + L(112, 28, 'Cozinha') + L(178, 28, 'Suíte'),
  cobertura:
    `<path class="pl-pool" d="M150 16H226V40H150Z"/>` +
    W('M8 52H232V152H8Z M8 8H136V52 M88 52V96M88 120V152M168 96V152') +
    D('M88 96A24 24 0 0 1 112 120') +
    `<path class="pl-stair" d="M120 60h24v28h-24zM120 67h24M120 74h24M120 81h24"/>` +
    L(28, 112, 'Estar, pé-direito duplo') + L(176, 128, 'Suíte') + L(20, 32, 'Terraço') + L(160, 32, 'Piscina'),
}

const TR = gen.track.tower
/** afim (lógica) do keyframe 02 até o quadro f, interpolada entre os quadros vizinhos */
function trackAt(f: number) {
  const i = Math.min(TR.m.length - 1, Math.max(0, f - TR.from))
  const a = Math.floor(i)
  const b = Math.min(TR.m.length - 1, a + 1)
  const t = i - a
  return TR.m[a].map((v: number, k: number) => v + (TR.m[b][k] - v) * t)
}
type Pt = [number, number]
/** canto (x, y) do keyframe 02 → px da tela, no quadro f */
function project(film: Film, f: number, x: number, y: number): Pt {
  const m = trackAt(f)
  const r = film.rect(film.cam, f)
  return [r.x + (m[0] * x + m[1] * y + m[2]) * r.s, r.y + (m[3] * x + m[4] * y + m[5]) * r.s]
}
const quad = (film: Film, f: number, y0: number, y1: number): Pt[] => [
  project(film, f, TOWER.x0, y0),
  project(film, f, TOWER.x1, y0),
  project(film, f, TOWER.x1, y1),
  project(film, f, TOWER.x0, y1),
]
const pts = (q: Pt[]) => q.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ')
const clamp01 = (x: number) => Math.min(1, Math.max(0, x))
// a abertura acelera no meio: a borda nunca fica parada no meio da tela
const inOut = gsap.parseEase('power3.inOut')

export function pavimentos(ctx: Ctx) {
  const { tl, film, reduced } = ctx
  const root = document.querySelector<HTMLElement>('.s-pav')!
  const svg = root.querySelector<SVGSVGElement>('.floors')!
  const band = svg.querySelector<SVGPolygonElement>('.floors__band')!
  const span = svg.querySelector<SVGPolygonElement>('.floors__span')!
  const tag = root.querySelector<HTMLElement>('.floors__tag')!
  const below = root.querySelector<HTMLElement>('.floors__below')!
  const tabs = [...root.querySelectorAll<HTMLButtonElement>('[role="tab"]')]
  const ficha = root.querySelector<HTMLElement>('.ficha')!
  const planBtn = root.querySelector<HTMLButtonElement>('.ficha__plan')!
  const planFig = root.querySelector<HTMLElement>('.planta')!
  const planG = planFig.querySelector<SVGGElement>('[data-plan]')!
  const corte = root.querySelector<SVGSVGElement>('.corte')!
  const card = root.querySelector<HTMLElement>('.s-pav__card')!

  // corte esquemático da torre: um traço por andar (1º embaixo, 20º em cima)
  const strokes = Array.from({ length: 20 }, (_, i) => `<line data-n="${i + 1}" x1="2" x2="14" y1="${97 - i * 4.9}" y2="${97 - i * 4.9}"/>`).join('')
  corte.innerHTML = strokes
  // o mesmo corte, ao pé da torre, quando o andar da tipologia não aparece na imagem (o garden): em vez
  // de uma faixa acesa, o traço do andar
  const belowCorte = below.querySelector<SVGSVGElement>('.corte')!
  belowCorte.innerHTML = strokes
  const corteLines = [...corte.querySelectorAll<SVGLineElement>('line'), ...belowCorte.querySelectorAll<SVGLineElement>('line')]
  let offImage = false

  let state: Typo | '' = ''
  const setState = (k: Typo) => {
    if (k === state) return
    state = k
    const d = DATA[k]
    tabs.forEach((t) => {
      const on = t.dataset.typo === k
      t.setAttribute('aria-selected', String(on))
      t.tabIndex = on ? 0 : -1
    })
    ficha.setAttribute('aria-labelledby', `tab-${k}`)
    for (const f of ['floor', 'area', 'suites', 'units', 'view', 'plancap'] as const) ficha.querySelector(`[data-f="${f}"]`)!.textContent = d[f]
    planG.innerHTML = PLANS[k]
    corteLines.forEach((l) => l.classList.toggle('on', d.floors.includes(Number(l.dataset.n))))
    tag.querySelector('[data-floors-n]')!.textContent = d.tag[0]
    below.querySelector('[data-below-n]')!.textContent = d.tag[0]
    below.querySelector('[data-below-l]')!.textContent = d.tag[1]
    offImage = d.floors.every((n) => floorTop(n) > 700) // nenhum andar da tipologia cabe na imagem
    tag.querySelector('[data-floors-l]')!.textContent = d.tag[1]
    root.dataset.typo = k
    // troca suave do conteúdo da ficha (não do cartão inteiro)
    if (!reduced) gsap.fromTo(ficha.querySelectorAll('.ficha__head, .ficha__dl'), { autoAlpha: 0.35 }, { autoAlpha: 1, duration: 0.35, ease: 'power1.out' })
    place(lastV)
  }

  const pick = (k: Typo) => {
    suggestTipo(DATA[k].name)
    if (reduced) setState(k)
    else ctx.go(STATES.find((s) => s.key === k)!.at, { duration: 0.9 })
  }
  tabs.forEach((t, i) => {
    t.addEventListener('click', () => pick(t.dataset.typo as Typo))
    t.addEventListener('keydown', (e) => {
      const j = e.key === 'ArrowRight' ? (i + 1) % tabs.length : e.key === 'ArrowLeft' ? (i - 1 + tabs.length) % tabs.length : e.key === 'Home' ? 0 : e.key === 'End' ? tabs.length - 1 : -1
      if (j < 0) return
      e.preventDefault()
      tabs[j].focus()
      pick(tabs[j].dataset.typo as Typo)
    })
  })
  planBtn.addEventListener('click', () => {
    const open = planFig.hidden
    planFig.hidden = !open
    planBtn.setAttribute('aria-expanded', String(open))
    planBtn.textContent = open ? 'Fechar planta' : 'Ver planta'
  })

  // Faixa acesa na torre (overlay SVG em px da tela, refeito a cada atualização)
  let lastV = 0
  const place = (v: number) => {
    if (reduced) return placeReduced()
    const f = film.frame
    const inScene = v >= P.from - 1 && v < T2.from
    svg.style.visibility = inScene ? 'visible' : 'hidden'
    if (!inScene) {
      tag.style.visibility = below.style.visibility = 'hidden'
      return
    }
    const a = clamp01((v - P.from) / 8) * (v < APPROACH.from ? 1 : 1 - clamp01((v - (T2.from - 6)) / 6))
    svg.style.opacity = String(a)
    const k = v < APPROACH.from ? state || 'tipo' : 'cobertura'
    const fr = Math.min(f, A.to)
    let b: Pt[] | null = null
    let s: Pt[] | null = null
    if (k === 'cobertura') b = quad(film, fr, COVER.y0, COVER.y1)
    else if (k === 'tipo') {
      b = quad(film, fr, floorTop(11), floorTop(10))
      s = quad(film, fr, floorTop(18), 760)
    }
    band.setAttribute('points', b ? pts(b) : '0,0')
    span.setAttribute('points', s ? pts(s) : '0,0')
    // etiqueta: à direita da faixa (à esquerda se não couber na tela)
    if (b) {
      const xr = Math.max(b[1][0], b[2][0])
      const xl = Math.min(b[0][0], b[3][0])
      const ym = (b[0][1] + b[3][1] + b[1][1] + b[2][1]) / 4
      const w = tag.offsetWidth
      const right = xr + 16 + w < film.w - 76
      const x = right ? xr + 16 : Math.max(12, xl - 16 - w)
      tag.style.transform = `translate3d(${Math.round(x)}px, ${Math.round(ym - tag.offsetHeight / 2)}px, 0)`
      tag.dataset.side = right ? 'r' : 'l'
      tag.style.visibility = 'visible'
      tag.style.opacity = String(a)
    } else tag.style.visibility = 'hidden'
    if (offImage && v < APPROACH.from) {
      const [x0] = project(film, fr, TOWER.x0, 700)
      const [x1] = project(film, fr, TOWER.x1, 700)
      below.style.transform = `translate3d(${Math.round((x0 + x1) / 2 - below.offsetWidth / 2)}px, 0, 0)`
      below.style.visibility = 'visible'
      below.style.opacity = String(a)
    } else below.style.visibility = 'hidden'
  }

  // movimento reduzido: a seção é uma imagem em cover; a faixa é desenhada sobre ela
  const placeReduced = () => {
    const box = root.getBoundingClientRect()
    const s = Math.max(box.width / 1280, box.height / 720)
    const ox = (box.width - 1280 * s) * (box.width / box.height < 1 ? 0.62 : 0.5)
    const oy = (box.height - 720 * s) / 2
    const P2 = (x: number, y: number): Pt => [ox + x * s, oy + y * s]
    const rect = (y0: number, y1: number) => [P2(TOWER.x0, y0), P2(TOWER.x1, y0), P2(TOWER.x1, y1), P2(TOWER.x0, y1)]
    const k = state || 'tipo'
    band.setAttribute('points', k === 'cobertura' ? pts(rect(COVER.y0, COVER.y1)) : k === 'tipo' ? pts(rect(floorTop(11), floorTop(10))) : '0,0')
    span.setAttribute('points', k === 'tipo' ? pts(rect(floorTop(18), 760)) : '0,0')
    tag.style.visibility = below.style.visibility = 'hidden'
  }

  setState('tipo')
  if (reduced) {
    window.addEventListener('resize', placeReduced)
    requestAnimationFrame(placeReduced)
    return
  }

  // Estados pelo scroll
  ctx.on((v) => {
    lastV = v
    if (v < APPROACH.from) {
      const s = STATES.find((x) => v >= x.from && v < x.to)!
      setState(s.key)
    }
    place(v)
    // T2: a faixa da cobertura (no último quadro da aproximação) cresce até a tela cheia
    if (v >= T2.from && v < T2.to) {
      const p = inOut(clamp01((v - T2.from) / (T2.to - T2.from)))
      const ti = film.nearest(A.to, -1)
      if (ti < 0) return
      const src = quad(film, ti, COVER.y0, COVER.y1)
      const m = 3
      const dst: Pt[] = [
        [-m, -m],
        [film.w + m, -m],
        [film.w + m, film.h + m],
        [-m, film.h + m],
      ]
      // a torre de fora cresce em volta da faixa (a câmera entra pela abertura); a faixa vai junto
      const ox = src.reduce((a, c) => a + c[0], 0) / 4
      const oy = src.reduce((a, c) => a + c[1], 0) / 4
      const zs = 1 + 0.35 * p
      const q = src.map(([x, y], k) => {
        const sx = ox + (x - ox) * zs
        const sy = oy + (y - oy) * zs
        return [sx + (dst[k][0] - sx) * p, sy + (dst[k][1] - sy) * p] as Pt
      })
      film.mask = {
        owner: 'T2',
        top: ti,
        scale: zs,
        ox,
        oy,
        key: q.map((c) => c.map((n) => n.toFixed(1)).join(',')).join(';'),
        path: (g, w, h) => {
          g.rect(0, 0, w, h)
          g.moveTo(q[0][0], q[0][1])
          for (let k = 1; k < 4; k++) g.lineTo(q[k][0], q[k][1])
          g.closePath()
        },
        // a abertura tem espessura: filete de bronze, sombra para dentro e o lado de fora recuando.
        // Tudo some perto do fim, quando a borda já saiu da tela.
        after: (g, w, h) => {
          const trace = (c: CanvasRenderingContext2D) => {
            c.moveTo(q[0][0], q[0][1])
            for (let k = 1; k < 4; k++) c.lineTo(q[k][0], q[k][1])
            c.closePath()
          }
          const fade = 1 - clamp01((p - 0.8) / 0.2)
          recede(g, trace, w, h, 0.28 * Math.sin(Math.PI * Math.min(1, p * 1.25)))
          innerShadow(g, trace, w, h, 10 + 26 * p, `rgba(24,16,8,${0.55 * fade})`)
          bronzeRim(g, trace, fade)
        },
      }
    } else if (film.mask?.owner === 'T2') film.mask = undefined
  })

  // Entrada e saída do título e do cartão; o filme parado, depois a aproximação e a T2
  const title = root.querySelector<HTMLElement>('.s-pav__title')!
  const ls = lines(title, ctx.mobile)
  gsap.set(ls, { yPercent: 150 })
  gsap.set(card, { autoAlpha: 0 })
  tl.set(root, { visibility: 'visible' }, P.from - 1)
  tl.fromTo(ls, { yPercent: 150 }, { yPercent: 0, duration: 14, ease: 'power3.out', stagger: 3, immediateRender: false }, P.from + 1)
  tl.fromTo(card, { autoAlpha: 0, y: 24 }, { autoAlpha: 1, y: 0, duration: 12, ease: 'power2.out', immediateRender: false }, P.from + 6)
  // no celular a torre ocupa a tela toda: o título sai antes de a faixa subir para o topo
  tl.to(ls, { yPercent: -150, autoAlpha: 0, duration: 10, ease: 'power2.in', stagger: 2 }, ctx.mobile ? 266 : APPROACH.from)
  tl.to(card, { autoAlpha: 0, y: 16, duration: 10, ease: 'power1.in' }, APPROACH.from)
  tl.fromTo(film, { frame: KF }, { frame: A.to, duration: APPROACH.to - APPROACH.from, ease: 'power1.in', immediateRender: false }, APPROACH.from)
  tl.fromTo(film, { frame: PH.from }, { frame: PH.from + T2_FRAMES, duration: T2.to - T2.from, immediateRender: false }, T2.from)
  tl.set(root, { visibility: 'hidden' }, P.to)
}
