import gsap from 'gsap'
import SplitText from 'gsap/SplitText'
import type { Ctx } from '../main'
import { seg, FRAME_W, FRAME_H, type Film } from '../film'
import { at } from '../timeline'

const S = seg('studio') // maquete no estúdio (quadros 1…57)
const T = seg('tower') // torre ao entardecer (começa depois do corte do fantasma)
const M = at('maquete')
const O = at('obra')
// T1, "linha de obra": a maquete (último quadro do estúdio) fica congelada por cima e a torre sobe por
// baixo dela. Os quadros com fantasma (c1 57–92) nunca entram: o corte fica escondido pela linha.
const T1 = { from: M.to, to: M.to + 60 }
const T1_FRAMES = 8 // quadros da torre que andam por baixo durante a cortina
const PAV = 24
// Casamento maquete → torre (px do quadro 1920, medidos nos quadros 57 e 58): o mesmo ponto da torre
// (centro do topo) nos dois, e a escala entre eles. No fim do hero a câmera leva a maquete exatamente
// para onde a torre real vai estar, e a cortina revela uma por baixo da outra sem desalinhar.
const MAQ = { x: 1295, y: 62 }
const TOW = { x: 1125, y: 82 }
const T1_SCALE = 1.09
const ROOF_Y = 0.035 // topo da maquete no primeiro quadro (fração da altura)
// borda direita da maquete (base inclusive) nos quadros em que o hero fica parado, medida nos
// quadros 1–37 (fração da largura); e o respiro mínimo até o painel de elevador
const MAQ_RIGHT = 1200 / 1280
const HERO_GAP = 48
const NO_EDGE = 1e5

/** Quebras de linha escolhidas à mão (data-d no desktop, data-m no celular): "|" quebra, *…* é itálico. */
export function setLines(el: HTMLElement, mobile: boolean) {
  const src = (mobile && el.dataset.m) || el.dataset.d
  if (!src) return
  el.innerHTML = src
    .split('|')
    .map((l) => l.replace(/\*(.+?)\*/g, '<em>$1</em>'))
    .join('<br>')
}

/** Linhas do título com máscara: entram de baixo por tempo (intro) e saem por scroll. */
export function lines(el: HTMLElement, mobile: boolean) {
  setLines(el, mobile)
  return SplitText.create(el, { type: 'lines', mask: 'lines', linesClass: 'line' }).lines
}

/** Hero: maquete parada e o título. Devolve a intro (por tempo), que main.ts toca depois do preloader. */
export function hero(ctx: Ctx) {
  const { tl, film, mobile } = ctx
  const title = document.querySelector<HTMLElement>('.s-hero__title')!
  const ls = lines(title, mobile)
  const rest = document.querySelectorAll('.s-hero [data-fade]')
  const inner = document.querySelector<HTMLElement>('.s-hero__inner')!

  // Câmera do hero. O fundo do estúdio foi achatado para a cor da página, então o quadro pode ficar
  // menor que a tela sem aparecer a borda: no desktop ele cabe inteiro na altura (telas largas), e em
  // pé ele desce para a base e deixa a parede de cima livre para o título.
  const heroCam = () => {
    const cover = Math.max(film.w / FRAME_W, film.h / FRAME_H)
    if (film.w / film.h < 0.9) {
      // Em pé: o topo da maquete fica logo abaixo do texto. O fundo é o gesso exato, então o quadro
      // pode descer além da base da tela sem aparecer borda. A maquete ocupa o espaço que sobra,
      // mas nunca menor do que o recorte em pé (720 px da fonte) consegue cobrir na largura.
      const textBottom = inner.getBoundingClientRect().bottom + 18
      const min = (film.w * (1920 / FRAME_W)) / 720 / cover
      const room = Math.max(200, film.h - textBottom)
      const zoom = Math.max(min, Math.min(1, room / 0.9 / FRAME_H / cover))
      return { zoom, fx: film.portraitFx(film.frame), fy: ROOF_Y, sx: 0.5, sy: textBottom / film.h, edge: NO_EDGE }
    }
    const fit = film.h / FRAME_H / cover
    // Respiro entre a maquete e o painel de elevador. A base da maquete sai pela borda do próprio
    // vídeo, então empurrar o quadro deixaria um corte seco: ele anda no máximo 4% da tela para a
    // esquerda e o resto da base some no gesso (borda esmaecida) a HERO_GAP px do painel.
    const w = FRAME_W * cover * fit
    const panel = document.querySelector('.elevator ol')?.getBoundingClientRect()
    const limit = (panel && panel.width ? panel.left : film.w) - HERO_GAP
    let sx = 0.66
    const right = sx * film.w + (MAQ_RIGHT - 0.64) * w
    sx -= Math.min(0.04 * film.w, Math.max(0, right - limit)) / film.w
    const edge = Math.min(film.w + 200, limit)
    return { zoom: fit, fx: 0.64, fy: 0.5, sx, sy: 0.5, edge }
  }
  Object.assign(film.cam, heroCam(), { clamp: false, free: true })
  film.frame = S.from

  // Intro (por tempo): linhas do título sobem, o resto aparece em seguida
  const intro = gsap.timeline({ paused: true })
  intro
    .fromTo(ls, { yPercent: 150 }, { yPercent: 0, duration: 1.1, ease: 'expo.out', stagger: 0.09 })
    .fromTo(rest, { autoAlpha: 0, y: 14 }, { autoAlpha: 1, y: 0, duration: 0.9, ease: 'power3.out', stagger: 0.08 }, 0.35)

  // Scroll: a maquete gira devagar (a própria câmera do vídeo) e o título sai por cima
  tl.to(film, {
    frame: S.to,
    duration: M.to - 4,
    // em pé, enquanto a câmera do hero está parada, ela acompanha o recorte do assunto quadro a quadro
    onUpdate: () => {
      if (film.portrait && cam.k === 0) film.cam.fx = film.portraitFx(film.frame)
    },
  }, 0)
  // sai por cima; a opacidade cai junto para nenhuma ponta de letra (descendente, til) sobrar na máscara
  tl.fromTo(ls, { yPercent: 0, autoAlpha: 1 }, { yPercent: -150, autoAlpha: 0, duration: 26, ease: 'power2.in', stagger: 4, immediateRender: false }, 22)
  tl.fromTo(rest, { autoAlpha: 1 }, { autoAlpha: 0, duration: 16, immediateRender: false }, 18)
  // a câmera vai do enquadramento do hero ao da cortina (maquete casada com a torre real)
  const cam = { k: 0 }
  tl.fromTo(
    cam,
    { k: 0 },
    {
      k: 1,
      duration: 34,
      ease: 'power2.inOut',
      immediateRender: false,
      onUpdate: () => {
        const h = heroCam()
        const e = t1TopCam(film)
        const k = cam.k
        film.cam.zoom = h.zoom + (e.zoom - h.zoom) * k
        film.cam.fx = h.fx + (e.fx - h.fx) * k
        film.cam.fy = h.fy + (e.fy - h.fy) * k
        film.cam.sx = h.sx + (e.sx - h.sx) * k
        film.cam.sy = h.sy + (e.sy - h.sy) * k
        // a borda esmaecida sai de cena enquanto a câmera vai para a cortina
        film.cam.edge = h.edge === undefined ? NO_EDGE : h.edge + (film.w + 400 - h.edge) * k
      },
    },
    M.to - 34,
  )
  window.addEventListener('resize', () => {
    if (cam.k === 0) Object.assign(film.cam, heroCam())
  })
  return intro
}

/** Câmera da maquete no fim do hero e na cortina: o topo dela cai sobre o topo da torre real. */
function t1TopCam(film: Film) {
  // onde o topo da torre real aparece na tela, com a câmera da torre (cover, centrada; em pé segue o recorte)
  const s = Math.max(film.w / FRAME_W, film.h / FRAME_H)
  const w = FRAME_W * s
  const h = FRAME_H * s
  const fx = film.portrait ? film.portraitFx(T.from) : 0.5
  const x = Math.min(0, Math.max(film.w - w, film.w * 0.5 - fx * w))
  const y = Math.min(0, Math.max(film.h - h, film.h * 0.5 - 0.5 * h))
  const px = x + (TOW.x / 1920) * w
  const py = y + (TOW.y / 1080) * h
  return { zoom: T1_SCALE, fx: MAQ.x / 1920, fy: MAQ.y / 1080, sx: px / film.w, sy: py / film.h, bg: film.cam.bg, clamp: false, free: true }
}

/** T1 e a obra: a torre sobe sobre a maquete e os números do empreendimento. */
export function obra(ctx: Ctx) {
  const { tl, film } = ctx
  const line = document.querySelector<HTMLElement>('.t1')!
  const pav = line.querySelector<HTMLElement>('[data-pav]')!
  const tag = line.querySelector<HTMLElement>('.t1__tag')!
  const wipe = { p: 0 }
  const placeLine = () => {
    const f = film.wipe.feather
    const y = film.h + f - wipe.p * (film.h + 2 * f) - f / 2
    line.style.transform = `translate3d(0, ${Math.round(y)}px, 0)`
    pav.textContent = String(Math.min(PAV, 1 + Math.floor(wipe.p * PAV))).padStart(2, '0')
    // a etiqueta some antes de a linha chegar ao cabeçalho
    tag.style.opacity = String(Math.max(0, Math.min(1, (y - 110) / 80)))
  }

  // a torre (por baixo) com a câmera normal; a maquete (por cima) com a câmera em que o hero terminou
  film.wipe.cam = t1TopCam(film)
  window.addEventListener('resize', () => (film.wipe.cam = t1TopCam(film)))
  tl.set(film.cam, { zoom: 1, fx: 0.5, fy: 0.5, sx: 0.5, sy: 0.5, clamp: true, free: false, edge: NO_EDGE }, T1.from)
  tl.set(film.wipe, { top: S.to }, T1.from)
  tl.set(line, { autoAlpha: 1 }, T1.from)
  tl.fromTo(film, { frame: T.from }, { frame: T.from + T1_FRAMES, duration: T1.to - T1.from, immediateRender: false }, T1.from)
  tl.fromTo(
    wipe,
    { p: 0 },
    {
      p: 1,
      duration: T1.to - T1.from,
      ease: 'power1.inOut',
      immediateRender: false,
      onUpdate: () => {
        film.wipe.p = wipe.p
        placeLine()
      },
    },
    T1.from,
  )
  tl.set(film.wipe, { top: 0 }, T1.to)
  tl.set(line, { autoAlpha: 0 }, T1.to)
  window.addEventListener('resize', placeLine)

  // A torre segue até o repouso (keyframe 02)
  tl.fromTo(film, { frame: T.from + T1_FRAMES }, { frame: T.to, duration: O.rest - T1.to, immediateRender: false }, T1.to)

  // Título e números
  const title = document.querySelector<HTMLElement>('.s-obra__title')!
  const ls = lines(title, ctx.mobile)
  gsap.set(ls, { yPercent: 150 })
  tl.set('.s-obra', { visibility: 'visible' }, T1.to - 8)
  tl.fromTo('.s-obra__mist', { autoAlpha: 0 }, { autoAlpha: 1, duration: 14, immediateRender: false }, T1.to - 8)
  tl.fromTo(ls, { yPercent: 150 }, { yPercent: 0, duration: 18, ease: 'power3.out', stagger: 4, immediateRender: false }, T1.to - 6)
  const stats = [...document.querySelectorAll<HTMLElement>('.s-obra [data-stat]')]
  stats.forEach((el, k) => {
    const to = Number(el.dataset.stat)
    const from = Number(el.dataset.from ?? 0)
    const num = el.querySelector<HTMLElement>('[data-num]')!
    const box = el.closest<HTMLElement>('.stat')!
    const o = { v: from }
    const t0 = T1.to + 8 + k * 10
    tl.fromTo(box, { autoAlpha: 0, y: 18 }, { autoAlpha: 1, y: 0, duration: 12, ease: 'power2.out', immediateRender: false }, t0)
    tl.fromTo(
      o,
      { v: from },
      {
        v: to,
        duration: 30,
        ease: 'power2.out',
        immediateRender: false,
        onUpdate: () => (num.textContent = Math.round(o.v).toLocaleString('pt-BR')),
      },
      t0,
    )
  })
  // saída para o próximo capítulo
  tl.to([ls, '.s-obra .stat'], { autoAlpha: 0, duration: 4 }, O.to - 4)
  // a névoa (só no celular) segura o título dos pavimentos e sai antes dos estados Tipo e Cobertura
  tl.to('.s-obra__mist', { autoAlpha: 0, duration: 8 }, O.to + 28)
  tl.set('.s-obra', { visibility: 'hidden' }, O.to + 36)
}
