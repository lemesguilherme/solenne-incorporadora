import gsap from 'gsap'
import type { Ctx } from '../main'
import { seg } from '../film'
import { at } from '../timeline'
import { lines } from './hero'

// Cobertura: o drone chega ao terraço e atravessa o vidro (c2 50→105). A travessia tem um corte
// (c2 106–117, um vaso do terraço sobreposto à oliveira): ele fica escondido pelo MONTANTE, uma coluna
// do caixilho que passa na frente da câmera, da direita para a esquerda. À esquerda da coluna ainda é
// o último quadro de antes do corte (congelado); à direita, já é a sala (c2 118+). A divisa fica no
// meio da coluna, que é opaca: as duas imagens nunca se tocam.
const PH = seg('penthouse')
const LV = seg('living')
const C = at('cobertura')
const MULLION = { from: C.to - 20, to: C.to }
const MULLION_FRAMES = 15 // quadros da sala que andam por baixo enquanto a coluna passa
const T2_END = PH.from + 6 // onde a T2 deixou o filme

const clamp01 = (x: number) => Math.min(1, Math.max(0, x))
const inOut = gsap.parseEase('sine.inOut')

export function cobertura(ctx: Ctx) {
  const { tl, film } = ctx
  const root = document.querySelector<HTMLElement>('.s-cob')!
  const title = root.querySelector<HTMLElement>('.s-cob__title')!
  const ls = lines(title, ctx.mobile)
  const fades = root.querySelectorAll('.eyebrow, .lede')
  const veil = root.querySelector('.veil')!
  gsap.set(ls, { yPercent: 150 })

  tl.fromTo(film, { frame: T2_END }, { frame: PH.to, duration: MULLION.from - C.from, immediateRender: false }, C.from)
  tl.set(root, { visibility: 'visible' }, C.from + 4)
  tl.fromTo(veil, { autoAlpha: 0 }, { autoAlpha: 1, duration: 12, immediateRender: false }, C.from + 4)
  tl.fromTo(fades[0], { autoAlpha: 0, y: 12 }, { autoAlpha: 1, y: 0, duration: 10, ease: 'power2.out', immediateRender: false }, C.from + 6)
  tl.fromTo(ls, { yPercent: 150 }, { yPercent: 0, duration: 16, ease: 'power3.out', stagger: 3, immediateRender: false }, C.from + 8)
  tl.fromTo(fades[1], { autoAlpha: 0, y: 12 }, { autoAlpha: 1, y: 0, duration: 12, ease: 'power2.out', immediateRender: false }, C.from + 18)
  // sai antes da travessia do vidro (o fundo vira interior e o texto já disse o que tinha a dizer)
  tl.to(ls, { yPercent: -150, autoAlpha: 0, duration: 12, ease: 'power2.in', stagger: 2 }, MULLION.from - 34)
  tl.to([fades, veil], { autoAlpha: 0, duration: 10 }, MULLION.from - 32)
  tl.set(root, { visibility: 'hidden' }, MULLION.from - 18)

  // a sala anda por baixo enquanto a coluna passa
  tl.fromTo(film, { frame: LV.from }, { frame: LV.from + MULLION_FRAMES, duration: MULLION.to - MULLION.from, immediateRender: false }, MULLION.from)

  // Montante: posição e largura pela fração p (0 → entra pela direita, 1 → saiu pela esquerda).
  // Fica mais largo no meio (passa mais perto da câmera), como a coluna real do caixilho no quadro 246.
  ctx.on((v) => {
    if (v < MULLION.from || v >= MULLION.to) {
      if (film.mask?.owner === 'mullion') film.mask = undefined
      return
    }
    const p = inOut(clamp01((v - MULLION.from) / (MULLION.to - MULLION.from)))
    const w = film.w
    const bw = w * (0.07 + 0.5 * Math.sin(Math.PI * p))
    const cx = w * (1.2 - 1.4 * p) // centro: de 1,2 w até -0,2 w
    const x0 = cx - bw / 2
    const x1 = cx + bw / 2
    const top = film.nearest(PH.to, -1)
    film.mask = {
      owner: 'mullion',
      top,
      key: `${x0.toFixed(1)}|${bw.toFixed(1)}`,
      // o quadro de antes do corte fica à esquerda do meio da coluna
      path: (g, _w, h) => g.rect(0, 0, Math.max(0, cx), h),
      after: (g, _w, h) => {
        // perfil de alumínio bronze: escuro nas bordas, um brilho estreito perto da face iluminada
        const gr = g.createLinearGradient(x0, 0, x1, 0)
        gr.addColorStop(0, 'rgba(24,20,17,0)')
        gr.addColorStop(0.04, '#181411')
        gr.addColorStop(0.22, '#2a241f')
        gr.addColorStop(0.3, '#5a4c40')
        gr.addColorStop(0.34, '#2d2621')
        gr.addColorStop(0.8, '#1d1915')
        gr.addColorStop(0.96, '#14110f')
        gr.addColorStop(1, 'rgba(20,17,15,0)')
        g.fillStyle = gr
        g.fillRect(x0, 0, bw, h)
      },
    }
  })
}
