import gsap from 'gsap'
import type { Ctx } from '../main'
import { seg } from '../film'
import { at } from '../timeline'
import { lines } from './hero'
import { innerShadow, plasterRim, recede } from './aperture'

// Lazer: a câmera cruza a sala (c3 1→49) e, em vez da dissolução sala→escada da fonte (c3 50–63, com
// a luminária e a claraboia em dobro), vem a T3, "óculo": a claraboia do último quadro da sala cresce
// até a tela cheia e mostra a escada (c3 64+) dentro dela. Na subida, um item de lazer por degrau.
// Rooftop: a câmera desacelera até a piscina (keyframe 04); a UI troca seca para a noite (main.ts).
const CR = seg('crossing')
const RT = seg('rooftop')
const Lz = at('lazer')
const R = at('rooftop')
const T3 = { from: Lz.from + 60, to: Lz.from + 90 }
const T3_FRAMES = 10
const CLIMB_END = Lz.to - 15 // fim da subida (c3 140)
const CLIMB_TO = RT.from + 76

// Claraboia no último quadro da sala (367 = c3 49), px lógicos: um quadrilátero inclinado, cortado
// pelo topo do quadro (os cantos de cima ficam acima da tela)
const SKY: [number, number][] = [
  [806, -40],
  [986, -40],
  [866, 98],
  [745, 106],
]
const clamp01 = (x: number) => Math.min(1, Math.max(0, x))
// o óculo acelera no meio: a borda nunca fica parada no meio da tela
const inOut = gsap.parseEase('power3.inOut')

/** quadrilátero com cantos arredondados (raio r, limitado pela metade do lado mais curto) */
function roundQuad(g: CanvasRenderingContext2D, q: [number, number][], r: number) {
  const n = q.length
  const mid = (a: [number, number], b: [number, number]) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]
  const s = mid(q[n - 1], q[0])
  g.moveTo(s[0], s[1])
  for (let k = 0; k < n; k++) {
    const a = q[k]
    const b = q[(k + 1) % n]
    const len = Math.min(Math.hypot(b[0] - a[0], b[1] - a[1]), Math.hypot(q[(k + n - 1) % n][0] - a[0], q[(k + n - 1) % n][1] - a[1]))
    g.arcTo(a[0], a[1], b[0], b[1], Math.min(r, len / 2))
  }
  g.closePath()
}

export function lazer(ctx: Ctx) {
  const { tl, film } = ctx
  const root = document.querySelector<HTMLElement>('.s-lazer')!

  tl.fromTo(film, { frame: CR.from }, { frame: CR.to, duration: T3.from - Lz.from, ease: 'sine.in', immediateRender: false }, Lz.from)
  tl.fromTo(film, { frame: RT.from }, { frame: RT.from + T3_FRAMES, duration: T3.to - T3.from, immediateRender: false }, T3.from)
  tl.fromTo(film, { frame: RT.from + T3_FRAMES }, { frame: CLIMB_TO, duration: CLIMB_END - T3.to, immediateRender: false }, T3.to)

  // T3: o óculo cresce até a tela cheia; um filete âmbar acompanha a borda e some no fim
  ctx.on((v) => {
    if (v < T3.from || v >= T3.to) {
      if (film.mask?.owner === 'T3') film.mask = undefined
      return
    }
    const p = inOut(clamp01((v - T3.from) / (T3.to - T3.from)))
    const ti = film.nearest(CR.to, -1)
    if (ti < 0) return
    const r = film.rect(film.cam, ti)
    const m = 4
    const dst: [number, number][] = [
      [-m, -m],
      [film.w + m, -m],
      [film.w + m, film.h + m],
      [-m, film.h + m],
    ]
    // a sala de fora cresce em volta do óculo (a câmera sobe por ele); o óculo vai junto
    const ox = r.x + (SKY.reduce((a, c) => a + c[0], 0) / 4) * r.s
    const oy = r.y + (SKY.reduce((a, c) => a + Math.max(0, c[1]), 0) / 4) * r.s
    const zs = 1 + 0.3 * p
    const q = SKY.map(([x, y], k) => {
      const sx = ox + (r.x + x * r.s - ox) * zs
      const sy = oy + (r.y + y * r.s - oy) * zs
      return [sx + (dst[k][0] - sx) * p, sy + (dst[k][1] - sy) * p] as [number, number]
    })
    const rad = 26 * r.s * (1 - p)
    film.mask = {
      owner: 'T3',
      top: ti,
      scale: zs,
      ox,
      oy,
      key: q.map((c) => c.map((n) => n.toFixed(1)).join(',')).join(';') + rad.toFixed(1),
      path: (g, w, h) => {
        g.rect(0, 0, w, h)
        roundQuad(g, q, rad)
      },
      // a borda é o próprio aro branco da claraboia: largo, claro, iluminado de cima, e faz sombra
      // para dentro; a sala em volta recua enquanto o óculo cresce
      after: (g, w, h) => {
        const trace = (c: CanvasRenderingContext2D) => roundQuad(c, q, rad)
        const fade = 1 - clamp01((p - 0.78) / 0.22)
        const ys = q.map((c) => c[1])
        recede(g, trace, w, h, 0.22 * Math.sin(Math.PI * Math.min(1, p * 1.25)), '40,32,22')
        innerShadow(g, trace, w, h, 8 + 22 * p, `rgba(60,44,28,${0.45 * fade})`)
        plasterRim(g, trace, (4 + 10 * (1 - p)) * r.s, Math.min(...ys), Math.max(...ys), fade)
      },
    }
  })

  // Título e itens de lazer (um a cada "degrau" de scroll)
  const title = root.querySelector<HTMLElement>('.s-lazer__title')!
  const ls = lines(title, ctx.mobile)
  const items = root.querySelectorAll<HTMLElement>('.amen__i')
  const veil = root.querySelector('.veil')!
  gsap.set(ls, { yPercent: 150 })
  gsap.set(items, { autoAlpha: 0 })
  const t0 = T3.to + 2
  tl.set(root, { visibility: 'visible' }, t0)
  tl.fromTo(veil, { autoAlpha: 0 }, { autoAlpha: 1, duration: 10, immediateRender: false }, t0)
  tl.fromTo(ls, { yPercent: 150 }, { yPercent: 0, duration: 16, ease: 'power3.out', stagger: 3, immediateRender: false }, t0 + 2)
  items.forEach((it, k) => {
    tl.fromTo(it, { autoAlpha: 0, x: -14 }, { autoAlpha: 1, x: 0, duration: 7, ease: 'power2.out', immediateRender: false }, t0 + 20 + k * 12)
  })
  tl.to([ls, items, veil], { autoAlpha: 0, duration: 7 }, Lz.to - 8)
  tl.set(root, { visibility: 'hidden' }, Lz.to)

}

export function rooftop(ctx: Ctx) {
  const { tl, film } = ctx
  const root = document.querySelector<HTMLElement>('.s-roof')!
  tl.fromTo(film, { frame: CLIMB_TO }, { frame: RT.to, duration: R.rest - 10 - CLIMB_END, ease: 'power2.out', immediateRender: false }, CLIMB_END)

  const title = root.querySelector<HTMLElement>('.s-roof__title')!
  const ls = lines(title, ctx.mobile)
  const eyebrow = root.querySelector('.eyebrow')!
  const btn = root.querySelector('.btn')!
  const veil = root.querySelector('.veil')!
  gsap.set(ls, { yPercent: 150 })
  const t0 = R.from + 46
  tl.set(root, { visibility: 'visible' }, t0 - 4)
  tl.fromTo(veil, { autoAlpha: 0 }, { autoAlpha: 1, duration: 14, immediateRender: false }, t0 - 4)
  tl.fromTo(eyebrow, { autoAlpha: 0, y: 12 }, { autoAlpha: 1, y: 0, duration: 10, ease: 'power2.out', immediateRender: false }, t0)
  tl.fromTo(ls, { yPercent: 150 }, { yPercent: 0, duration: 18, ease: 'power3.out', stagger: 4, immediateRender: false }, t0 + 3)
  tl.fromTo(btn, { autoAlpha: 0, y: 14 }, { autoAlpha: 1, y: 0, duration: 12, ease: 'power2.out', immediateRender: false }, t0 + 18)
}
