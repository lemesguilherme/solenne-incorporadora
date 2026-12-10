import './fonts.css'
import './style.css'
import gsap from 'gsap'
import ScrollTrigger from 'gsap/ScrollTrigger'
import SplitText from 'gsap/SplitText'
import Lenis from 'lenis'
import { Film, STILLS } from './film'
import { SCENES, TOTAL } from './timeline'
import { hero, obra, setLines } from './scenes/hero'
import { later } from './scenes/later'
import { setupRec } from './rec'
import { setupTouchLanding, GLIDE_LERP } from './touch'
import { fitOpsz } from './opsz'

gsap.registerPlugin(ScrollTrigger, SplitText)

const params = new URLSearchParams(location.search)
const REC = params.has('rec')
const mobile = window.matchMedia('(max-width: 760px)').matches
const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches
const coarse = window.matchMedia('(pointer: coarse)').matches
// No toque cada capítulo ocupa mais scroll que no desktop (uma passada de dedo não atravessa um
// capítulo inteiro). A timeline continua em vh de desktop; só a pista fica mais longa.
export const SCROLL_MUL = coarse && !REC ? 1.3 : 1

export type Ctx = {
  tl: gsap.core.Timeline
  film: Film
  mobile: boolean
  rec: boolean
}

document.documentElement.classList.toggle('is-rec', REC)
document.documentElement.classList.toggle('reduced', reduced && !REC)
document.documentElement.style.setProperty('--track-vh', String(TOTAL * SCROLL_MUL))
document.body.classList.add('is-loading')
history.scrollRestoration = 'manual'
window.scrollTo(0, 0)

const film = new Film(document.querySelector<HTMLCanvasElement>('.film')!, { mobile })
film.hq = REC
if (params.has('perf') || REC) (window as any).__film = film
gsap.ticker.add(() => film.render())

// prefers-reduced-motion: sem filme nem scroll suave; cada capítulo vira uma seção estática com a
// imagem de repouso dele e o texto no estado final, com um fade ao entrar na tela.
async function bootReduced() {
  await document.fonts.ready
  document.querySelectorAll<HTMLElement>('[data-d]').forEach((el) => setLines(el, mobile))
  fitOpsz()
  document.querySelectorAll<HTMLElement>('[data-bg-still]').forEach((el) => {
    const s = STILLS.find((x) => x.name === el.dataset.bgStill)!
    el.style.backgroundImage = `url(${s.file})`
  })
  document.querySelectorAll<HTMLElement>('[data-stat]').forEach((el) => {
    el.querySelector('[data-num]')!.textContent = Number(el.dataset.stat).toLocaleString('pt-BR')
  })
  const io = new IntersectionObserver((entries) => entries.forEach((e) => e.isIntersecting && e.target.classList.add('is-in')), {
    threshold: 0.2,
  })
  document.querySelectorAll('.layer').forEach((l) => io.observe(l))
  document.querySelector('.preloader')?.remove()
  document.body.classList.remove('is-loading')
}

async function boot() {
  if (reduced && !REC) return bootReduced()
  let target = 0
  const loading = film.load((p) => (target = p), { firstFull: 20 })
  await document.fonts.ready
  fitOpsz()

  const tl = gsap.timeline({ paused: true, defaults: { ease: 'none' } })
  const ctx: Ctx = { tl, film, mobile, rec: REC }
  const intro = hero(ctx)
  obra(ctx)
  later(ctx)
  tl.set({}, {}, TOTAL)

  // Painel de elevador: acende o "andar" do capítulo atual
  const floors = [...document.querySelectorAll<HTMLButtonElement>('[data-floor]')]
  let sceneIdx = -1
  tl.eventCallback('onUpdate', () => {
    // rolou antes de a intro terminar: a intro pula para o fim e a timeline é reaplicada
    if (intro.progress() < 1 && tl.time() > 1) {
      intro.progress(1)
      const t = tl.time()
      tl.time(0, true)
      tl.time(t)
    }
    const v = tl.time()
    const i = Math.max(0, SCENES.findIndex((s) => v >= s.from && v < s.to))
    if (i !== sceneIdx) {
      sceneIdx = i
      floors.forEach((b) =>
        b.dataset.floor!.split(' ').includes(SCENES[i].key) ? b.setAttribute('aria-current', 'step') : b.removeAttribute('aria-current'),
      )
    }
  })
  if (params.has('perf') || REC) (window as any).__tl = tl

  const st = ScrollTrigger.create({
    trigger: '.track',
    start: 'top top',
    end: 'bottom bottom',
    animation: tl,
    scrub: REC ? true : coarse ? 0.4 : 0.5,
  })

  let lenis: Lenis | undefined
  if (!REC) {
    lenis = new Lenis({ lerp: 0.09, wheelMultiplier: 0.9, syncTouch: coarse, syncTouchLerp: GLIDE_LERP, touchInertiaExponent: 1.4 })
    lenis.on('scroll', ScrollTrigger.update)
    gsap.ticker.add((t) => lenis!.raf(t * 1000))
    gsap.ticker.lagSmoothing(0)
    lenis.stop()
    if (coarse) setupTouchLanding(lenis, st)
  }
  if (params.has('perf')) (window as any).__lenis = lenis

  const toVh = (vh: number) => st.start + (vh / TOTAL) * (st.end - st.start)
  floors.forEach((b) =>
    b.addEventListener('click', () => {
      const s = SCENES.find((x) => x.key === b.dataset.floor!.split(' ')[0])!
      const y = toVh(s.rest)
      const dist = Math.abs(y - window.scrollY) / innerHeight
      lenis ? lenis.scrollTo(y, { duration: Math.min(3.2, 1.1 + dist / 3.8) }) : window.scrollTo(0, y)
    }),
  )

  window.addEventListener('resize', () => {
    film.resize()
    fitOpsz()
    ScrollTrigger.refresh()
  })

  if (REC) {
    setupRec({ st, intro, film, ready: loading.all })
    document.querySelector('.preloader')?.remove()
    document.body.classList.remove('is-loading')
    return
  }

  // Preloader: a planta se desenha conforme os quadros chegam; depois some num fade
  const plan = document.querySelector<SVGElement>('.preloader__plan')!
  const pct = document.querySelector<HTMLElement>('[data-pct]')!
  const shown = { v: 0 }
  const tick = () => {
    shown.v += (target - shown.v) * 0.12
    plan.style.setProperty('--p', String(shown.v))
    pct.textContent = String(Math.min(100, Math.round(shown.v * 100)))
  }
  gsap.ticker.add(tick)
  await Promise.all([loading.ready, new Promise((r) => setTimeout(r, 600))])
  target = 1
  await new Promise<void>((r) => gsap.to(shown, { v: 1, duration: 0.25, ease: 'power2.out', onComplete: r }))
  gsap.ticker.remove(tick)
  film.blankFrames = 0
  gsap
    .timeline()
    .to('.preloader', { autoAlpha: 0, duration: 0.8, ease: 'power2.inOut' })
    .add(() => {
      intro.play()
      lenis?.start()
    }, 0.3)
    .add(() => {
      document.querySelector('.preloader')?.remove()
      document.body.classList.remove('is-loading')
    })
}

boot()
