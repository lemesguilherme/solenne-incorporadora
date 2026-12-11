// Transições da Etapa 2, com o mesmo desenho das do filme, feitas em DOM (as camadas aqui são imagens
// e painéis, não o canvas):
// - óculo (T3): a camada nova aparece por um círculo que cresce, com aro de gesso
// - abertura (T2): um painel nasce da faixa do andar e se abre até a tela cheia, com filete de bronze
// - montante: uma peça escura cruza a tela inteira; o que troca por trás dela não é visto
import gsap from 'gsap'
import { clamp } from './dom'

/** `ring`: elemento .ex__ring (aro). `at`: centro do óculo, em frações da tela. */
export function oculus(incoming: HTMLElement, out: HTMLElement | null, ring: HTMLElement, reduced: boolean, at: [number, number] = [0.5, 0.4]): Promise<void> {
  return new Promise((done) => {
    incoming.hidden = false
    const finish = () => {
      if (out) out.hidden = true
      done()
    }
    if (reduced) {
      gsap.fromTo(incoming, { opacity: 0 }, { opacity: 1, duration: 0.35, onComplete: finish })
      return
    }
    const cx = innerWidth * at[0]
    const cy = innerHeight * at[1]
    const R = Math.hypot(Math.max(cx, innerWidth - cx), Math.max(cy, innerHeight - cy)) + 24
    const s = { r: Math.min(innerWidth, innerHeight) * 0.035 }
    const apply = () => {
      incoming.style.clipPath = `circle(${s.r}px at ${cx}px ${cy}px)`
      const p = s.r / R
      Object.assign(ring.style, { width: `${s.r * 2}px`, height: `${s.r * 2}px`, transform: `translate3d(${cx - s.r}px, ${cy - s.r}px, 0)`, opacity: String(1 - clamp((p - 0.75) / 0.25)), borderWidth: `${4 + 12 * p}px` })
    }
    ring.style.visibility = 'visible'
    apply()
    gsap.to(s, {
      r: R,
      duration: 1.15,
      ease: 'power3.inOut',
      onUpdate: apply,
      onComplete: () => {
        incoming.style.clipPath = ''
        ring.style.visibility = 'hidden'
        finish()
      },
    })
  })
}

export type Box = { x: number; y: number; w: number; h: number }

/** T2: `panel` (fixo, tela cheia) abre a partir de `from`. `rim`: filhos .rim (dois filetes) dentro do painel. */
export function unfold(panel: HTMLElement, from: Box, reduced: boolean, reverse = false): Promise<void> {
  return new Promise((done) => {
    if (reduced) {
      gsap.fromTo(panel, { opacity: reverse ? 1 : 0 }, { opacity: reverse ? 0 : 1, duration: 0.3, onComplete: done })
      return
    }
    const W = innerWidth
    const H = innerHeight
    const top = panel.querySelector<HTMLElement>('.rim--t')
    const bot = panel.querySelector<HTMLElement>('.rim--b')
    // 1) a faixa vira uma linha de luz de borda a borda; 2) a linha se abre para cima e para baixo
    const s = { l: from.x, r: W - from.x - from.w, t: from.y, b: H - from.y - from.h, a: 1 }
    const apply = () => {
      panel.style.clipPath = `inset(${s.t}px ${s.r}px ${s.b}px ${s.l}px)`
      if (top && bot) {
        top.style.transform = `translate3d(0, ${s.t}px, 0)`
        bot.style.transform = `translate3d(0, ${H - s.b - 2}px, 0)`
        top.style.opacity = bot.style.opacity = String(s.a)
        top.style.clipPath = bot.style.clipPath = `inset(0 ${s.r}px 0 ${s.l}px)`
      }
    }
    const tl = gsap.timeline({
      onUpdate: apply,
      onComplete: () => {
        if (!reverse) panel.style.clipPath = ''
        done()
      },
      onReverseComplete: done,
    })
    tl.to(s, { l: 0, r: 0, duration: 0.42, ease: 'power2.inOut' })
      .to(s, { t: 0, b: 0, duration: 0.78, ease: 'power3.inOut' }, 0.3)
      .to(s, { a: 0, duration: 0.25, ease: 'none' }, 0.86)
    apply()
    if (reverse) tl.progress(1).reverse()
  })
}

/** Montante: cobre a tela, chama `swap` com tudo coberto e descobre do outro lado. */
export function mullion(bar: HTMLElement, reduced: boolean, swap: () => void | Promise<void>): Promise<void> {
  return new Promise((done) => {
    if (reduced) {
      gsap.to(bar, { opacity: 1, duration: 0.2, onComplete: async () => (await swap(), gsap.to(bar, { opacity: 0, duration: 0.25, onComplete: done })) })
      return
    }
    gsap.set(bar, { visibility: 'visible', opacity: 1, xPercent: -104 })
    gsap.to(bar, {
      xPercent: 0,
      duration: 0.34,
      ease: 'power2.in',
      onComplete: async () => {
        await swap()
        gsap.to(bar, { xPercent: 104, duration: 0.42, ease: 'power2.out', onComplete: () => (gsap.set(bar, { visibility: 'hidden' }), done()) })
      },
    })
  })
}
