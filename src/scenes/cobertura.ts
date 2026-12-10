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
const MULLION = { from: C.to - 14, to: C.to }
const MULLION_FRAMES = 15 // quadros da sala que andam por baixo enquanto a coluna passa
const T2_END = PH.from + 6 // onde a T2 deixou o filme

const clamp01 = (x: number) => Math.min(1, Math.max(0, x))
const inOut = gsap.parseEase('power1.inOut')

/**
 * Textura do perfil (desenhada uma vez): bronze escovado. Na largura, o perfil arredondado do
 * caixilho com um reflexo estreito; na altura, o degradê metálico (mais claro em cima); e riscos finos
 * verticais do escovado.
 */
function mullionTexture() {
  const W = 512
  const H = 512
  const c = document.createElement('canvas')
  c.width = W
  c.height = H
  const g = c.getContext('2d')!
  const across = g.createLinearGradient(0, 0, W, 0)
  across.addColorStop(0, '#1f1812')
  across.addColorStop(0.1, '#33271d')
  across.addColorStop(0.24, '#5a4532')
  across.addColorStop(0.3, '#8f7050')
  across.addColorStop(0.335, '#e4c9a2')
  across.addColorStop(0.37, '#7d6046')
  across.addColorStop(0.55, '#4c3a2b')
  across.addColorStop(0.8, '#30251c')
  across.addColorStop(1, '#1d1610')
  g.fillStyle = across
  g.fillRect(0, 0, W, H)
  const down = g.createLinearGradient(0, 0, 0, H)
  down.addColorStop(0, 'rgba(255,236,210,0.16)')
  down.addColorStop(0.45, 'rgba(255,236,210,0)')
  down.addColorStop(1, 'rgba(10,6,2,0.28)')
  g.fillStyle = down
  g.fillRect(0, 0, W, H)
  // escovado: riscos verticais de 1 px, claros e escuros, com intensidade pseudoaleatória fixa
  let seed = 7
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647)
  for (let x = 0; x < W; x++) {
    const a = rnd() * 0.035
    g.fillStyle = rnd() > 0.5 ? `rgba(255,240,220,${a})` : `rgba(0,0,0,${a})`
    g.fillRect(x, 0, 1, H)
  }
  return c
}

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

  // Montante: a coluna do caixilho passa na frente da câmera, da direita para a esquerda, rápida.
  // Largura de no máximo ~19% da tela (mais larga no meio, quando está mais perto). O motion blur são
  // as bordas esmaecidas na direção do movimento; a divisa entre as duas imagens fica no meio da
  // coluna, onde ela é sempre opaca (o miolo opaco nunca tem menos de ~2% da tela).
  let tex: HTMLCanvasElement | undefined
  let band: HTMLCanvasElement | undefined
  ctx.on((v) => {
    if (v < MULLION.from || v >= MULLION.to) {
      if (film.mask?.owner === 'mullion') film.mask = undefined
      return
    }
    const p = inOut(clamp01((v - MULLION.from) / (MULLION.to - MULLION.from)))
    const w = film.w
    const bw = w * (0.06 + 0.13 * Math.sin(Math.PI * p))
    const cx = w * (1.12 - 1.24 * p) // centro: de 1,12 w até -0,12 w
    const blur = Math.min(bw * 0.2, w * 0.016)
    const x0 = cx - bw / 2
    const top = film.nearest(PH.to, -1)
    film.mask = {
      owner: 'mullion',
      top,
      key: `${x0.toFixed(1)}|${bw.toFixed(1)}`,
      // o quadro de antes do corte fica à esquerda do meio da coluna
      path: (g, _w, h) => g.rect(0, 0, Math.max(0, cx), h),
      after: (g, _w, h) => {
        if (x0 > w || x0 + bw < 0) return
        tex ??= mullionTexture()
        const dpr = g.getTransform().a
        const bwPx = Math.ceil(bw * dpr)
        const hPx = Math.ceil(h * dpr)
        band ??= document.createElement('canvas')
        if (band.width < bwPx || band.height !== hPx) (band.width = Math.max(bwPx, Math.ceil(w * 0.2 * dpr))), (band.height = hPx)
        const b = band.getContext('2d')!
        b.globalCompositeOperation = 'copy'
        b.drawImage(tex, 0, 0, bwPx, hPx)
        // motion blur: as duas bordas somem em degradê
        b.globalCompositeOperation = 'destination-in'
        const f = (blur / bw) * 0.999
        const gr = b.createLinearGradient(0, 0, bwPx, 0)
        gr.addColorStop(0, 'rgba(0,0,0,0)')
        gr.addColorStop(f, 'rgba(0,0,0,1)')
        gr.addColorStop(1 - f, 'rgba(0,0,0,1)')
        gr.addColorStop(1, 'rgba(0,0,0,0)')
        b.fillStyle = gr
        b.fillRect(0, 0, bwPx, hPx)
        g.save()
        g.setTransform(1, 0, 0, 1, 0, 0)
        g.drawImage(band, 0, 0, bwPx, hPx, Math.round(x0 * dpr), 0, bwPx, hPx)
        g.restore()
      },
    }
  })
}
