import './fonts.css'
import './style.css'
import './chapters.css'
import gsap from 'gsap'
import ScrollTrigger from 'gsap/ScrollTrigger'
import SplitText from 'gsap/SplitText'
import Lenis from 'lenis'
import { Film, STILLS, FIXED, avifSupport, stillUrl, rev } from './film'
import { SCENES, TOTAL, at } from './timeline'
import { hero, obra, setLines } from './scenes/hero'
import { pavimentos } from './scenes/pavimentos'
import { cobertura } from './scenes/cobertura'
import { sala } from './scenes/sala'
import { lazer, rooftop } from './scenes/lazer'
import { setupRec } from './rec'
import { setupTouchLanding, GLIDE_LERP } from './touch'
import { setupMagnet } from './magnet'
import { setupElevator } from './elevator'
import { setupVisit, firstVisitField } from './visit'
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
  reduced: boolean
  /** chamado a cada atualização da timeline, com a posição em vh (estados discretos e overlays) */
  on: (fn: (v: number) => void) => void
  /** leva o scroll até uma posição da timeline (vh) */
  go: (vh: number, opts?: { duration?: number }) => void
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

const updaters: ((v: number) => void)[] = []
let lenis: Lenis | undefined
let st: ScrollTrigger | undefined

/** CTAs "Agende sua visita": rola até o formulário e põe o foco no primeiro campo ao chegar. */
/** Etapa 2: "Escolha seu andar". O módulo (fachada interativa, planta, ambientes) só é baixado no
 *  clique; passar o mouse ou focar o botão adianta o pedaço de código, que é pequeno. */
function setupExplore() {
  const load = () => import('./explore/index')
  document.querySelectorAll<HTMLButtonElement>('[data-explore]').forEach((btn) => {
    btn.addEventListener('pointerenter', load, { once: true })
    btn.addEventListener('focus', load, { once: true })
    btn.addEventListener('click', async () => {
      const typo = document.querySelector<HTMLElement>('.s-pav [role="tab"][aria-selected="true"]')?.dataset.typo as 'garden' | 'tipo' | 'cobertura' | undefined
      const { openExplore } = await load()
      openExplore({ typo, pause: () => lenis?.stop(), resume: () => lenis?.start() })
    })
  })
}

function setupCtas() {
  const visit = document.querySelector<HTMLElement>('#visita')!
  document.querySelectorAll<HTMLAnchorElement>('[data-cta]').forEach((a) =>
    a.addEventListener('click', (e) => {
      e.preventDefault()
      const y = visit.getBoundingClientRect().top + window.scrollY
      const focus = () => firstVisitField()?.focus({ preventScroll: true })
      if (lenis) {
        const dist = Math.abs(y - window.scrollY) / innerHeight
        lenis.scrollTo(y, { duration: Math.min(3.4, 1 + dist / 5), onComplete: focus })
      } else {
        visit.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth' })
        setTimeout(focus, reduced ? 0 : 700)
      }
    }),
  )
}

// prefers-reduced-motion: sem filme nem scroll suave; cada capítulo vira uma seção estática com a
// imagem de repouso dele e o texto no estado final, com um fade ao entrar na tela. Seletor, hotspots
// e formulário continuam funcionando.
async function bootReduced() {
  await document.fonts.ready
  document.querySelectorAll<HTMLElement>('[data-d]').forEach((el) => setLines(el, mobile))
  fitOpsz()
  document.querySelectorAll<HTMLElement>('[data-bg-still]').forEach((el) => {
    const s = STILLS.find((x) => x.name === el.dataset.bgStill)!
    el.style.backgroundImage = `url(${s.file})`
  })
  // capítulos sem keyframe: a âncora daquele quadro refeita em alta definição (em pé, o recorte que segue
  // o assunto); sem ela, o próprio quadro do filme
  const avif = await avifSupport
  const tall = mobile && window.innerWidth / window.innerHeight <= 0.66
  document.querySelectorAll<HTMLElement>('[data-bg-frame]').forEach((el) => {
    const s = FIXED.find((x) => x.frame === +el.dataset.bgFrame!)
    const url = s ? stillUrl(tall ? s.portrait.file : s.file, s, avif) : `/frames/${el.dataset.bgFrame!.padStart(4, '0')}.webp${rev(+el.dataset.bgFrame!)}`
    el.style.backgroundImage = `url(${url})`
  })
  document.querySelectorAll<HTMLElement>('[data-stat]').forEach((el) => {
    el.querySelector('[data-num]')!.textContent = Number(el.dataset.stat).toLocaleString('pt-BR')
  })
  const ctx: Ctx = {
    tl: gsap.timeline({ paused: true }),
    film,
    mobile,
    rec: false,
    reduced: true,
    on: () => {},
    go: () => {},
  }
  pavimentos(ctx)
  sala(ctx)
  const io = new IntersectionObserver((entries) => entries.forEach((e) => e.isIntersecting && e.target.classList.add('is-in')), {
    threshold: 0.2,
  })
  document.querySelectorAll('.layer').forEach((l) => io.observe(l))
  setupElevator({ go: (key) => document.querySelector(`.s-${sectionOf(key)}`)?.scrollIntoView(), mobile })
  setupVisit()
  setupCtas()
  setupExplore()
  document.querySelector('.preloader')?.remove()
  document.body.classList.remove('is-loading')
}
const sectionOf = (key: string) =>
  ({ maquete: 'hero', obra: 'obra', pavimentos: 'pav', cobertura: 'cob', sala: 'sala', lazer: 'lazer', rooftop: 'roof' })[key]

async function boot() {
  if (reduced && !REC) return bootReduced()
  let target = 0
  const loading = film.load((p) => (target = p), { firstFull: 20 })
  await document.fonts.ready
  fitOpsz()

  const tl = gsap.timeline({ paused: true, defaults: { ease: 'none' } })
  const toY = (vh: number) => (st ? st.start + (vh / TOTAL) * (st.end - st.start) : 0)
  const ctx: Ctx = {
    tl,
    film,
    mobile,
    rec: REC,
    reduced: false,
    on: (fn) => updaters.push(fn),
    go: (vh, opts) => {
      const y = toY(vh)
      const dist = Math.abs(y - window.scrollY) / innerHeight
      if (lenis) lenis.scrollTo(y, { duration: opts?.duration ?? Math.min(3.2, 1.1 + dist / 3.8) })
      else window.scrollTo(0, y)
    },
  }
  const intro = hero(ctx)
  obra(ctx)
  pavimentos(ctx)
  cobertura(ctx)
  sala(ctx)
  lazer(ctx)
  rooftop(ctx)
  tl.set({}, {}, TOTAL)

  // tema: troca seca para a noite no rooftop (sem tween: a UI inteira muda de uma vez)
  const R = at('rooftop')
  const root = document.documentElement
  ctx.on((v) => {
    const night = v >= R.from
    if ((root.dataset.tone === 'night') !== night) root.dataset.tone = night ? 'night' : 'day'
  })

  const elevator = setupElevator({ go: (key) => ctx.go(SCENES.find((s) => s.key === key)!.rest), mobile })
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
    for (const fn of updaters) fn(v)
    const i = Math.max(0, SCENES.findIndex((s) => v >= s.from && v < s.to))
    const k = v >= TOTAL ? SCENES.length - 1 : i
    if (k !== sceneIdx) {
      sceneIdx = k
      elevator.set(SCENES[k].key)
    }
  })
  if (params.has('perf') || REC) (window as any).__tl = tl

  st = ScrollTrigger.create({
    trigger: '.track',
    start: 'top top',
    end: 'bottom bottom',
    animation: tl,
    scrub: REC ? true : coarse ? 0.4 : 0.5,
  })
  // o primeiro estado (antes de qualquer scroll) também passa pelos overlays
  for (const fn of updaters) fn(0)

  if (!REC) {
    lenis = new Lenis({ lerp: 0.09, wheelMultiplier: 0.9, syncTouch: coarse, syncTouchLerp: GLIDE_LERP, touchInertiaExponent: 1.4 })
    lenis.on('scroll', ScrollTrigger.update)
    gsap.ticker.add((t) => lenis!.raf(t * 1000))
    gsap.ticker.lagSmoothing(0)
    lenis.stop()
    if (coarse) setupTouchLanding(lenis, st)
    // depois do pouso do toque: o ímã só age com a página já parada
    const magnet = setupMagnet(lenis, st)
    if (params.has('perf')) (window as any).__magnet = magnet
  }
  if (params.has('perf')) (window as any).__lenis = lenis
  setupVisit()
  setupCtas()
  setupExplore()

  window.addEventListener('resize', () => {
    film.resize()
    fitOpsz()
    ScrollTrigger.refresh()
    for (const fn of updaters) fn(tl.time())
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
  film.release() // só agora a janela de quadros à frente do scroll começa a usar a rede
  root.dataset.revealed = '1'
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
