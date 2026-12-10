import type Lenis from 'lenis'
import type ScrollTrigger from 'gsap/ScrollTrigger'
import { SCENES, TOTAL } from './timeline'

// Toque (pointer: coarse): o Lenis move a página 1:1 com o dedo (syncTouch) e, ao soltar, este
// módulo decide onde o filme pousa, no lugar da inércia nativa (longa e diferente em cada aparelho).
//   - Deslize: distância proporcional à velocidade do dedo em px/s (medida nos próprios toques, não
//     por quadro: igual em tela de 60 e de 120 Hz), com teto de ~1 tela. O Lenis desacelera até
//     lá com o mesmo lerp, então o freio é sempre o mesmo e previsível.
//   - Pouso: se o ponto de chegada cai a até ±WINDOW vh (da timeline) de um ponto de repouso que
//     está À FRENTE no sentido do gesto, o alvo vira esse ponto. Nunca para trás, nunca com o dedo
//     na tela, e qualquer toque novo cancela (o Lenis zera o movimento no touchstart).
export const GLIDE_LERP = 0.085
const TAU = 0.2 // s: deslize = velocidade × TAU
const MAX_GLIDE = 1.0 // em telas
const MIN_SPEED = 220 // px/s: abaixo disso é um arraste que parou, sem deslize
const WINDOW = 9 // vh da timeline

export function setupTouchLanding(lenis: Lenis, st: ScrollTrigger) {
  let samples: { t: number; y: number }[] = []
  let lastDir = 1
  const toPx = (u: number) => st.start + (u / TOTAL) * (st.end - st.start)
  const pxPerUnit = () => (st.end - st.start) / TOTAL

  window.addEventListener('touchstart', (e) => (samples = [{ t: e.timeStamp, y: e.touches[0].clientY }]), { passive: true })
  window.addEventListener(
    'touchmove',
    (e) => {
      const y = e.touches[0].clientY
      const prev = samples[samples.length - 1]
      if (prev && y !== prev.y) lastDir = y < prev.y ? 1 : -1 // dedo sobe = página desce
      samples.push({ t: e.timeStamp, y })
      while (samples.length > 2 && e.timeStamp - samples[0].t > 100) samples.shift()
    },
    { passive: true },
  )
  // registrado depois do Lenis: roda depois que ele já reagiu ao touchend e sobrescreve o alvo
  window.addEventListener(
    'touchend',
    (e) => {
      if (lenis.isStopped || e.touches.length) return
      const s = samples
      samples = []
      if (s.length < 2) return
      const a = s[0]
      const b = s[s.length - 1]
      // dedo parado antes de soltar: sem deslize
      const v = e.timeStamp - b.t > 60 || b.t === a.t ? 0 : ((a.y - b.y) / (b.t - a.t)) * 1000
      const pos = lenis.animatedScroll
      const glide = Math.abs(v) < MIN_SPEED ? 0 : Math.sign(v) * Math.min(MAX_GLIDE * innerHeight, Math.abs(v) * TAU)
      const dir = glide ? Math.sign(glide) : lastDir
      let land = Math.max(0, Math.min(lenis.limit, pos + glide))

      // pouso: ponto de repouso à frente, perto de onde o deslize terminaria
      const win = WINDOW * pxPerUnit()
      let best = Infinity
      for (const sc of SCENES) {
        const y = toPx(sc.rest)
        if ((y - pos) * dir < -2) continue // já ficou para trás
        const d = Math.abs(y - land)
        if (d <= win && d < Math.abs(best - land)) best = y
      }
      if (best !== Infinity) land = best
      if (Math.abs(land - pos) > 1) lenis.scrollTo(land, { lerp: GLIDE_LERP })
    },
    { passive: true },
  )
}
