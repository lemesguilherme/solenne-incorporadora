import gsap from 'gsap'
import ScrollTrigger from 'gsap/ScrollTrigger'
import type { Film } from './film'
import { TOTAL } from './timeline'

// Modo gravação (?rec=1): scroll determinístico em função do tempo.
// Cada ponto é [segundo, posição em vh]; dois pontos com o mesmo vh = pausa. Entre pontos, sine.inOut.
// Ritmo: ~30–40 vh/s nos trechos em movimento e uma pausa curta em cada repouso para o texto assentar.
export const REC_POINTS: [number, number][] = [
  [0, 0], // intro do hero
  [2.8, 0], // hero segura depois que a intro assenta
  [6.2, 150], // maquete gira, título sai, a torre sobe (T1)
  [8.6, 232], // números
  [10.0, 236], // repouso na torre (keyframe 02)
  [11.6, 258], // seletor entra (garden)
  [12.6, 262],
  [13.8, 292], // tipo: o 11º acende
  [15.0, 294],
  [16.2, 326], // cobertura
  [17.2, 330],
  [20.0, 390], // o drone se aproxima com a faixa presa à torre
  [21.8, 420], // T2: o pavimento se abre
  [24.2, 466], // cobertura duplex
  [25.6, 474],
  [28.2, 540], // travessia do vidro
  [29.4, 560], // montante
  [32.4, 640], // a sala assenta; hotspots entram
  [35.4, 668], // (em pé: panorâmica da oliveira à escada)
  [36.8, 700],
  [38.6, 760], // cruza a sala
  [40.2, 790], // T3: óculo
  [43.8, 872], // subida com os itens de lazer
  [45.0, 876],
  [48.4, 990], // rooftop à noite
  [50.0, 1002], // título e CTA
  [52.0, 1004],
]
export const INTRO_DUR = 1.5
const INTRO_LEAD = 0.35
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
    // o vídeo abre com as linhas do título já subindo (o primeiro quadro nunca é a parede vazia)
    intro.progress(Math.min(1, (t + INTRO_LEAD) / INTRO_DUR))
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
