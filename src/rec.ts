import gsap from 'gsap'
import ScrollTrigger from 'gsap/ScrollTrigger'
import type { Film } from './film'
import { TOTAL } from './timeline'

// Modo gravação (?rec=1): scroll determinístico em função do tempo.
// Cada ponto é [segundo, posição em vh]; dois pontos com o mesmo vh = pausa. Entre pontos, sine.inOut.
// (Etapa 1: hero, T1 e obra; os demais capítulos entram quando forem desenhados.)
export const REC_POINTS: [number, number][] = [
  [0, 0], // intro do hero
  [2.8, 0], // hero segura depois que a intro assenta
  [6.2, 150], // maquete gira, título sai, a torre sobe (T1)
  [8.6, 232], // números
  [10.0, 236], // repouso na torre (keyframe 02)
]
export const INTRO_DUR = 1.5
export const REC_DURATION = REC_POINTS[REC_POINTS.length - 1][0]

const ease = gsap.parseEase('sine.inOut')

export function vhAt(t: number) {
  const p = REC_POINTS
  if (t <= p[0][0]) return p[0][1]
  for (let i = 1; i < p.length; i++) {
    if (t <= p[i][0]) {
      const [t0, v0] = p[i - 1]
      const [t1, v1] = p[i]
      return v0 + (v1 - v0) * ease((t - t0) / (t1 - t0))
    }
  }
  return p[p.length - 1][1]
}

type Opts = { st: ScrollTrigger; intro: gsap.core.Timeline; film: Film; ready: Promise<void> }

export function setupRec({ st, intro, film, ready }: Opts) {
  const toY = (vh: number) => st.start + (vh / TOTAL) * (st.end - st.start)
  const seek = (t: number) => {
    intro.progress(Math.min(1, t / INTRO_DUR))
    window.scrollTo(0, toY(vhAt(t)))
    ScrollTrigger.update()
    film.dirty = true
    film.render()
  }
  // para screenshots e verificações: posição direta em vh, com a intro já concluída
  const seekVh = (vh: number) => {
    intro.progress(1)
    window.scrollTo(0, toY(vh))
    ScrollTrigger.update()
    film.dirty = true
    film.render()
  }
  const api = { ready, duration: REC_DURATION, seek, seekVh, vhAt, done: false, frame: () => film.frame }
  ;(window as any).__rec = api
  seek(0)

  if (new URLSearchParams(location.search).has('drive')) return
  ready.then(() => {
    const t0 = performance.now() + 400
    const loop = () => {
      const t = (performance.now() - t0) / 1000
      seek(Math.max(0, t))
      if (t < REC_DURATION + 0.5) requestAnimationFrame(loop)
      else api.done = true
    }
    requestAnimationFrame(loop)
  })
}
