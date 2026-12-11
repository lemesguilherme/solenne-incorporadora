// Etapa 2, fachada interativa: "Escolha seu andar".
// Uma camada modal sobre o filme, com a torre inteira vista de frente, em cover (src/explore/data.ts →
// frameRect). As faixas dos andares vêm de src/floors.json e são desenhadas num SVG com o viewBox do
// quadro lógico, dentro do mesmo retângulo da imagem: acompanham a fachada em qualquer tela. Onde a
// imagem sobra na vertical (tela larga e baixa, ou a gaveta do celular), a fachada desliza só o que
// falta para o andar escolhido e a sua etiqueta ficarem inteiros na área livre.
// - trilho vertical (role=slider): setas, Home/End, PageUp/PageDown; Enter abre a planta
// - ficha do andar (no celular, gaveta na base)
// - pontos de vista: Aérea e Rua entram pelo óculo (T3); Entardecer ↔ Hora azul é um crossfade em dois
//   tempos entre fotos da mesma tomada (o céu escurece, depois as janelas acendem)
// - "Explorar planta": a faixa do andar se abre até a tela cheia (T2) e mostra a planta 3D
// - "Vista do andar": panorama arrastável com a vista daquela altura
// Nada daqui é baixado antes do clique em "Escolha seu andar" (src/main.ts importa este módulo sob demanda).
import gsap from 'gsap'
import './explore.css'
import { fitOpsz } from '../opsz'
import { ALT_VIEWS, BANDS, FLOORS, FRONT, REF, TOWER, TYPOS, VIEWS, floorView, frameRect, ord, pick, typoOf, viewOf, type Series, type TypoKey, type ViewKey } from './data'
import { announce, clamp, el, picture, ready, reducedMotion, trap } from './dom'
import { oculus as fxOculus } from './fx'
import { openPlan, warmPlan } from './plan'

export type ExploreOpts = { typo?: TypoKey; trigger?: HTMLElement | null; pause?: () => void; resume?: () => void }

const START: Record<TypoKey, number> = { garden: 1, tipo: 11, cobertura: TYPOS.cobertura.floors[0] }
const isFront = (v: ViewKey) => v === 'entardecer' || v === 'noite'
let active = false

export function openExplore(opts: ExploreOpts = {}) {
  if (active) return
  active = true
  const reduced = reducedMotion()
  const mq = matchMedia('(max-width: 760px)')
  const tall = () => mq.matches && innerWidth / innerHeight <= 0.66
  const fine = matchMedia('(hover: hover) and (pointer: fine)').matches

  const root = el(`
<div class="ex" role="dialog" aria-modal="true" aria-labelledby="ex-title" data-tone="day" data-view="entardecer">
  <div class="ex__stage">
    <div class="ex__layer ex__front">
      <div class="ex__frame">
        <div class="ex__imgs"></div>
        <svg class="ex__bands" viewBox="0 0 ${REF.w} ${REF.h}" preserveAspectRatio="none" aria-hidden="true">
          <g data-hits></g>
          <g class="ex__band" visibility="hidden"><rect /><path class="rim" /><path class="glint" /></g>
        </svg>
      </div>
    </div>
    <div class="ex__ring" aria-hidden="true"></div>
  </div>
  <div class="ex__veil" aria-hidden="true"></div>
  <header class="ex__top">
    <div>
      <p class="ex__eyebrow">Ourela · fachada poente</p>
      <h2 id="ex-title" class="display ex__title">Escolha <em>seu andar.</em></h2>
    </div>
    <button type="button" class="ex__close" aria-label="Voltar ao filme"><span>Voltar ao filme</span><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg></button>
  </header>
  <p class="ex__tag" aria-hidden="true"><b data-t="n"></b><span data-t="l"></span></p>
  <div class="ex__rail">
    <p class="ex__zones" aria-hidden="true"><span>Cobertura</span><span>Tipo</span><span>Garden</span></p>
    <div class="ex__track" role="slider" tabindex="0" aria-orientation="vertical" aria-label="Andar" aria-valuemin="1" aria-valuemax="${FLOORS}" aria-keyshortcuts="Enter">
      <div class="ex__ticks" aria-hidden="true">${Array.from({ length: FLOORS }, (_, i) => `<i data-n="${FLOORS - i}"></i>`).join('')}</div>
      <div class="ex__thumb" aria-hidden="true"><b data-thumb></b></div>
    </div>
  </div>
  <section class="ex__card" aria-labelledby="ex-floor">
    <p class="ex__typo" data-c="typo"></p>
    <h3 id="ex-floor" class="ex__floor"><span data-c="n"></span> pavimento</h3>
    <dl class="ex__dl">
      <div><dt>Área privativa</dt><dd data-c="area"></dd></div>
      <div><dt>Suítes</dt><dd data-c="suites"></dd></div>
      <div><dt>Vagas</dt><dd data-c="vagas"></dd></div>
      <div><dt data-c="xk"></dt><dd data-c="xv"></dd></div>
      <div class="wide"><dt>Orientação solar</dt><dd data-c="sol"></dd></div>
      <div class="wide"><dt>Vista</dt><dd data-c="view"></dd></div>
    </dl>
    <div class="ex__actions">
      <button type="button" class="btn ex__go">Explorar planta</button>
      <button type="button" class="link ex__pano-btn">Vista do andar</button>
    </div>
  </section>
  <div class="ex__views" role="radiogroup" aria-label="Pontos de vista">
    ${VIEWS.map((v) => `<button type="button" role="radio" aria-checked="false" tabindex="-1" data-view="${v.key}">${v.label}</button>`).join('')}
  </div>
  <p class="visually-hidden" aria-live="polite" data-live></p>
</div>`)
  const q = <T extends Element = HTMLElement>(s: string) => root.querySelector<T>(s)!
  const frame = q('.ex__frame')
  const imgs = q('.ex__imgs')
  const svg = q<SVGSVGElement>('.ex__bands')
  const hits = q<SVGGElement>('[data-hits]')
  const band = q<SVGGElement>('.ex__band')
  const tag = q('.ex__tag')
  const track = q('.ex__track')
  const thumb = q('.ex__thumb')
  const card = q('.ex__card')
  const live = q('[data-live]')
  const ring = q('.ex__ring')
  const stage = q('.ex__stage')
  const radios = [...root.querySelectorAll<HTMLButtonElement>('.ex__views button')]
  const ticks = [...root.querySelectorAll<HTMLElement>('.ex__ticks i')]

  // ---- imagens da fachada: a hora azul só entra quando pedida
  const isTall = tall()
  const crop = isTall ? FRONT.tall : { x: 0, w: REF.w }
  const src = (s: Series) => (isTall ? `${s.base}-p` : pick(s))
  imgs.style.left = `${(crop.x / REF.w) * 100}%`
  imgs.style.width = `${(crop.w / REF.w) * 100}%`
  imgs.innerHTML = picture(src(FRONT.day), 'A torre Ourela no fim da tarde, vista de frente, do jardim à cobertura', 'ex__img is-day')
  let nightOff: HTMLImageElement | undefined
  let nightOn: HTMLImageElement | undefined
  const loadNight = () => {
    if (!nightOff) {
      imgs.insertAdjacentHTML('beforeend', picture(src(FRONT.off), '', 'ex__img is-off') + picture(src(FRONT.on), '', 'ex__img is-on'))
      nightOff = imgs.querySelector<HTMLImageElement>('.is-off')!
      nightOn = imgs.querySelector<HTMLImageElement>('.is-on')!
    }
    // espera a decodificação (com folga para rede lenta): a troca dispara assim que as duas chegam
    return Promise.all([ready(nightOff, 30000), ready(nightOn, 30000)])
  }

  // ---- faixas
  hits.innerHTML = Object.entries(BANDS)
    .map(([n, b]) => `<rect data-n="${n}" x="${TOWER.x0 - 14}" y="${b.y0}" width="${TOWER.x1 - TOWER.x0 + 28}" height="${b.y1 - b.y0}" />`)
    .join('')
  let floor = 0
  let view: ViewKey = 'entardecer'
  let lastFront: ViewKey = 'entardecer'
  let rect = frameRect(innerWidth, innerHeight, isTall)
  let lift = 0 // px que a fachada sobe em relação ao centro, para o andar escolhido ficar na área livre

  const layout = () => {
    rect = frameRect(innerWidth, innerHeight, isTall)
    Object.assign(frame.style, { left: `${rect.x}px`, top: `${rect.y}px`, width: `${rect.w}px`, height: `${rect.h}px` })
    place()
  }
  const bandBox = (n: number) => {
    const b = BANDS[n]
    return { x: rect.x + TOWER.x0 * rect.s, y: rect.y + b.y0 * rect.s - lift, w: (TOWER.x1 - TOWER.x0) * rect.s, h: (b.y1 - b.y0) * rect.s }
  }
  const views = q('.ex__views')
  const top = q('.ex__top')
  /** Área livre para a faixa e a etiqueta: abaixo do título (quando ele passa por cima da torre) e acima
   *  da gaveta e dos pontos de vista. */
  const safe = () => {
    const sheet = mq.matches ? card.offsetHeight : 0
    const x0 = rect.x + TOWER.x0 * rect.s
    const x1 = rect.x + TOWER.x1 * rect.s
    const over = (r: DOMRect) => r.right > x0 - 12 && r.left < x1 + 12
    const head = top.querySelector('div')!.getBoundingClientRect()
    const vr = views.getBoundingClientRect()
    const y0 = over(head) ? head.bottom + 10 : mq.matches ? 64 : Math.min(40, innerHeight * 0.05)
    const y1 = Math.min(innerHeight - sheet, over(vr) && vr.height ? vr.top : innerHeight) - 12
    return { sheet, y0, y1 }
  }
  /** `pan`: a fachada pode deslizar (falso quando o andar veio do cursor sobre a torre: a imagem não
   *  pode andar debaixo dele). */
  const place = (pan = true) => {
    const b = BANDS[floor]
    const { sheet, y0, y1 } = safe()
    root.style.setProperty('--sheet', `${sheet}px`)
    const th = tag.offsetHeight
    const tw = tag.offsetWidth
    if (pan && b) {
      // o menor deslize que põe a faixa (e a etiqueta, um pouco mais alta que ela) no miolo da área livre,
      // longe das bordas; o limite é a própria imagem, que nunca descobre o fundo
      const half = Math.max(0, th - (b.y1 - b.y0) * rect.s) / 2 + (tw + 36 > rect.x + TOWER.x0 * rect.s ? th + 8 : 0)
      const m = (y1 - y0) * 0.2
      const up = rect.y + b.y0 * rect.s - half - (y0 + m) // lift máximo: o topo da faixa no limite de cima
      const down = rect.y + b.y1 * rect.s + half - (y1 - m) // lift mínimo: a base da faixa no de baixo
      lift = clamp(clamp(lift, down, Math.max(down, up)), rect.y, Math.max(rect.y, rect.y + rect.h - (innerHeight - sheet)))
    }
    frame.style.transform = `translate3d(0, ${-lift}px, 0)`
    const on = isFront(view)
    svg.style.visibility = on ? 'visible' : 'hidden'
    if (!on || !b) return void (tag.style.visibility = 'hidden')
    band.setAttribute('visibility', 'visible')
    const w = TOWER.x1 - TOWER.x0
    const r = band.querySelector('rect')!
    r.setAttribute('x', String(TOWER.x0))
    r.setAttribute('y', String(b.y0))
    r.setAttribute('width', String(w))
    r.setAttribute('height', String(b.y1 - b.y0))
    const d = `M${TOWER.x0} ${b.y0}h${w}M${TOWER.x0} ${b.y1}h${w}`
    band.querySelector('.rim')!.setAttribute('d', d)
    band.querySelector('.glint')!.setAttribute('d', d)
    // etiqueta: à direita da faixa; sem espaço, à esquerda; sem espaço dos dois lados (celular estreito),
    // por cima da faixa, encostada na borda. Sempre inteira dentro da tela.
    tag.style.visibility = 'visible'
    const box = bandBox(floor)
    const edge = mq.matches ? 62 : 150 // o trilho dos andares fica à direita
    const side = box.x + box.w + 18 + tw < innerWidth - edge ? 'r' : box.x - 18 - tw > 10 ? 'l' : 'o'
    const x = side === 'r' ? box.x + box.w + 18 : side === 'l' ? box.x - 18 - tw : Math.max(10, innerWidth - edge - tw)
    // por cima: logo acima da faixa; no topo da área livre, logo abaixo dela
    const y = side !== 'o' ? box.y + box.h / 2 - th / 2 : box.y - th - 8 >= y0 ? box.y - th - 8 : box.y + box.h + 8
    tag.dataset.side = side
    tag.style.transform = `translate3d(${Math.round(x)}px, ${Math.round(clamp(y, 10, innerHeight - sheet - th - 8))}px, 0)`
  }

  const setText = (k: string, v: string) => (card.querySelector(`[data-c="${k}"]`)!.textContent = v)
  const select = (n: number, how: 'init' | 'rail' | 'band' = 'rail') => {
    n = clamp(Math.round(n), 1, FLOORS)
    if (n === floor) return
    const prev = floor ? typoOf(floor) : null
    floor = n
    const t = typoOf(n)
    setText('typo', t.name)
    setText('n', ord(n))
    setText('area', t.area)
    setText('suites', t.suites)
    setText('vagas', t.vagas)
    setText('xk', t.extra[0])
    setText('xv', t.extra[1])
    setText('sol', t.sol)
    setText('view', viewOf(n))
    tag.querySelector('[data-t="n"]')!.textContent = ord(n)
    tag.querySelector('[data-t="l"]')!.textContent = t.name
    track.setAttribute('aria-valuenow', String(n))
    track.setAttribute('aria-valuetext', `${ord(n)} pavimento, ${t.name}`)
    thumb.style.setProperty('--p', String((n - 1) / (FLOORS - 1)))
    thumb.querySelector('[data-thumb]')!.textContent = String(n)
    ticks.forEach((i) => i.classList.toggle('on', Number(i.dataset.n) === n))
    root.dataset.typo = t.key
    if (how !== 'init') {
      announce(live, `${ord(n)} pavimento. ${t.name}, ${t.area}, ${t.suites} suítes, ${t.vagas} vagas.`)
      if (!reduced && prev && prev.key !== t.key) gsap.fromTo(card.querySelectorAll('.ex__typo, .ex__dl'), { autoAlpha: 0.3 }, { autoAlpha: 1, duration: 0.4, ease: 'power1.out' })
      // escolher um andar numa vista sem faixas volta para a fachada de frente
      if (!isFront(view)) return void setView(lastFront)
    }
    place(how !== 'band')
  }

  hits.addEventListener('click', (e) => {
    const n = Number((e.target as SVGElement).dataset?.n)
    if (n) select(n, 'band')
  })
  if (fine) hits.addEventListener('pointerover', (e) => {
    const n = Number((e.target as SVGElement).dataset?.n)
    if (n) select(n, 'band')
  })

  // ---- trilho (slider vertical)
  const fromY = (y: number) => {
    const r = track.getBoundingClientRect()
    const pad = 22
    return 1 + (1 - clamp((y - r.top - pad) / (r.height - 2 * pad))) * (FLOORS - 1)
  }
  let dragging = false
  track.addEventListener('pointerdown', (e) => {
    dragging = true
    track.setPointerCapture(e.pointerId)
    select(fromY(e.clientY))
  })
  track.addEventListener('pointermove', (e) => dragging && select(fromY(e.clientY)))
  const drop = () => (dragging = false)
  track.addEventListener('pointerup', drop)
  track.addEventListener('pointercancel', drop)
  track.addEventListener('keydown', (e) => {
    const step: Record<string, number> = { ArrowUp: 1, ArrowRight: 1, ArrowDown: -1, ArrowLeft: -1, PageUp: 5, PageDown: -5 }
    if (e.key in step) select(floor + step[e.key])
    else if (e.key === 'Home') select(1)
    else if (e.key === 'End') select(FLOORS)
    else if (e.key === 'Enter') goPlan()
    else return
    e.preventDefault()
  })

  // ---- pontos de vista
  const alts = new Map<string, HTMLElement>()
  const altLayer = (key: 'aerea' | 'rua') => {
    let l = alts.get(key)
    if (!l) {
      const v = VIEWS.find((x) => x.key === key)!
      l = el(`<div class="ex__layer ex__alt" hidden>${picture(pick(ALT_VIEWS[key]), v.alt, 'ex__img')}</div>`)
      l.querySelector('img')!.style.objectPosition = v.pos!
      stage.insertBefore(l, ring)
      alts.set(key, l)
    }
    return l
  }
  const layerOf = (v: ViewKey) => (isFront(v) ? q('.ex__front') : altLayer(v as 'aerea' | 'rua'))
  let busy = false
  let lightTl: gsap.core.Timeline | undefined
  /** Entardecer ↔ Hora azul sobre a mesma torre: primeiro o céu, depois as janelas. */
  const setLight = (night: boolean, instant = false) => {
    lightTl?.kill()
    root.dataset.tone = night ? 'night' : 'day'
    if (!nightOff || !nightOn) return
    const off = nightOff.closest('picture')!
    const on = nightOn.closest('picture')!
    if (instant || reduced) return void gsap.set([off, on], { opacity: night ? 1 : 0 })
    lightTl = gsap.timeline()
    if (night) lightTl.to(off, { opacity: 1, duration: 1.5, ease: 'sine.inOut' }).to(on, { opacity: 1, duration: 1.3, ease: 'power2.in' }, 0.9)
    else lightTl.to(on, { opacity: 0, duration: 0.9, ease: 'power1.out' }).to(off, { opacity: 0, duration: 1.4, ease: 'sine.inOut' }, 0.5)
  }
  const oculus = (incoming: HTMLElement, out: HTMLElement) => (stage.insertBefore(incoming, ring), fxOculus(incoming, out, ring, reduced))
  const setView = async (v: ViewKey) => {
    if (busy || v === view) return
    busy = true
    const from = view
    radios.forEach((r) => {
      const on = r.dataset.view === v
      r.setAttribute('aria-checked', String(on))
      r.tabIndex = on ? 0 : -1
    })
    root.dataset.loading = '1'
    // se a imagem ainda está chegando, o próprio chip mostra o carregamento (só depois de um instante:
    // com a imagem já em cache nada pisca)
    const chip = radios.find((r) => r.dataset.view === v)!
    const wait = setTimeout(() => ((chip.dataset.busy = '1'), chip.setAttribute('aria-busy', 'true')), 140)
    if (v === 'noite') await loadNight()
    const incoming = layerOf(v)
    if (!isFront(v)) await ready(incoming.querySelector('img'), 30000)
    clearTimeout(wait)
    delete chip.dataset.busy
    chip.removeAttribute('aria-busy')
    delete root.dataset.loading
    if (!active) return
    view = v
    root.dataset.view = v
    announce(live, `Ponto de vista: ${VIEWS.find((x) => x.key === v)!.label}.`)
    if (isFront(from) && isFront(v)) {
      setLight(v === 'noite')
      lastFront = v
    } else {
      const out = layerOf(from)
      if (isFront(v)) {
        lastFront = v
        setLight(v === 'noite', true)
      } else root.dataset.tone = 'day'
      place()
      await oculus(incoming, out)
    }
    place()
    busy = false
  }
  radios.forEach((r, i) => {
    r.addEventListener('click', () => setView(r.dataset.view as ViewKey))
    r.addEventListener('keydown', (e) => {
      const j = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? (i + 1) % radios.length : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? (i - 1 + radios.length) % radios.length : -1
      if (j < 0) return
      e.preventDefault()
      radios[j].focus()
      setView(radios[j].dataset.view as ViewKey)
    })
  })
  radios.find((r) => r.dataset.view === view)!.setAttribute('aria-checked', 'true')
  radios.find((r) => r.dataset.view === view)!.tabIndex = 0

  // ---- planta (T2) e vista do andar
  const go = q<HTMLButtonElement>('.ex__go')
  const goPlan = async () => {
    if (busy) return
    if (!isFront(view)) await setView(lastFront)
    openPlan({ typo: typoOf(floor).key, floor, from: bandBox(floor), zoom: frame, night: view === 'noite' })
  }
  go.addEventListener('click', goPlan)
  const warm = () => warmPlan(typoOf(floor).key)
  go.addEventListener('pointerenter', warm)
  go.addEventListener('focus', warm)
  q('.ex__pano-btn').addEventListener('click', () => openPano(floor))

  // ---- abrir e fechar
  const page = [...document.body.children].filter((c) => c !== root && !(c as HTMLElement).classList.contains('preloader')) as HTMLElement[]
  const close = () => {
    if (!active) return
    active = false
    window.removeEventListener('resize', layout)
    page.forEach((c) => c.removeAttribute('inert'))
    release() // depois de liberar a página: o foco volta ao botão que abriu
    document.documentElement.classList.remove('ex-open')
    opts.resume?.()
    gsap.to(root, { opacity: 0, duration: reduced ? 0.15 : 0.45, ease: 'power1.inOut', onComplete: () => root.remove() })
  }
  q('.ex__close').addEventListener('click', close)
  root.addEventListener('wheel', (e) => e.preventDefault(), { passive: false })
  document.body.appendChild(root)
  document.documentElement.classList.add('ex-open')
  const back = document.activeElement // antes de a página ficar inerte (um elemento inerte perde o foco)
  page.forEach((c) => c.setAttribute('inert', ''))
  opts.pause?.()
  fitOpsz(root)
  select(START[opts.typo ?? 'tipo'], 'init')
  layout()
  window.addEventListener('resize', layout)
  const release = trap(root, close, track, back)
  gsap.fromTo(root, { opacity: 0 }, { opacity: 1, duration: reduced ? 0.15 : 0.5, ease: 'power1.out' })
  if (!reduced) gsap.from(root.querySelectorAll('.ex__top > div, .ex__card, .ex__rail, .ex__views'), { y: 14, opacity: 0, duration: 0.6, ease: 'power2.out', stagger: 0.06, delay: 0.12, clearProps: 'transform,opacity' })
  requestAnimationFrame(() => place())
  // Hora azul sem espera: com a fachada aberta e o navegador ocioso, as duas imagens da noite (janelas
  // apagadas e acesas) já vêm na série desta tela. Com economia de dados ou conexão lenta, só no clique.
  const conn = (navigator as any).connection
  const frugal = !!conn && (conn.saveData || /^(slow-2g|2g|3g)$/.test(conn.effectiveType ?? ''))
  const idle: (f: () => void, o?: { timeout: number }) => void = (window as any).requestIdleCallback ?? ((f: () => void) => setTimeout(f, 200))
  if (!frugal) gsap.delayedCall(reduced ? 0.2 : 0.8, () => active && idle(() => active && void loadNight(), { timeout: 2500 }))
  if (new URLSearchParams(location.search).has('perf')) (window as any).__ex = { select, setView, get floor() { return floor }, get view() { return view }, bandBox }
}

/** Vista do andar: panorama arrastável (mouse, toque e setas) com a fotografia daquela faixa de altura. */
function openPano(n: number) {
  const v = floorView(n)
  // folga para arrastar: a foto cobre a tela com 14% de sobra na dimensão que limita (em tela 16:9 isso
  // dá ~130 px para cada lado). A série é escolhida já contando a ampliação, para não perder nitidez.
  const ZOOM = 1.14
  const root = el(`
<div class="pano" role="dialog" aria-modal="true" aria-labelledby="pano-title">
  <div class="pano__view" tabindex="0" role="img" aria-label="Vista aproximada do ${ord(n)} andar: ${v.note}. Arraste ou use as setas para olhar em volta.">
    ${picture(pick(v.img, ZOOM), '', 'pano__img')}
  </div>
  <div class="pano__bar">
    <p id="pano-title" class="pano__label"><b>Vista aproximada do ${ord(n)} andar</b><span>${v.note}</span></p>
    <button type="button" class="pill pano__close">Fechar vista</button>
  </div>
  <p class="pano__hint" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M4 12h16M8 8l-4 4 4 4M16 8l4 4-4 4" /></svg>Arraste para olhar em volta</p>
</div>`)
  const viewEl = root.querySelector<HTMLElement>('.pano__view')!
  const img = root.querySelector<HTMLImageElement>('.pano__img')!
  img.draggable = false
  const pos = { x: 0, y: 0, w: 0, h: 0, minX: 0, minY: 0 }
  const apply = () => (img.style.transform = `translate3d(${pos.x}px, ${pos.y}px, 0)`)
  const fit = (keep = false) => {
    const fx = keep && pos.minX ? pos.x / pos.minX : 0.5
    const fy = keep && pos.minY ? pos.y / pos.minY : 0.56 // um pouco abaixo do centro: mais chão, menos céu
    pos.w = Math.ceil(Math.max(innerWidth, (innerHeight * 16) / 9) * ZOOM)
    pos.h = Math.ceil((pos.w * 9) / 16)
    img.style.width = `${pos.w}px`
    img.style.height = `${pos.h}px`
    pos.minX = innerWidth - pos.w
    pos.minY = innerHeight - pos.h
    pos.x = fx * pos.minX
    pos.y = fy * pos.minY
    apply()
  }
  const move = (dx: number, dy: number) => {
    pos.x = clamp(pos.x + dx, pos.minX, 0)
    pos.y = clamp(pos.y + dy, pos.minY, 0)
    apply()
  }
  let last: { x: number; y: number } | null = null
  let vel = { x: 0, y: 0 }
  let glide = 0
  viewEl.addEventListener('pointerdown', (e) => {
    cancelAnimationFrame(glide)
    last = { x: e.clientX, y: e.clientY }
    vel = { x: 0, y: 0 }
    viewEl.setPointerCapture(e.pointerId)
    root.classList.add('is-used')
  })
  viewEl.addEventListener('pointermove', (e) => {
    if (!last) return
    vel = { x: e.clientX - last.x, y: e.clientY - last.y }
    move(vel.x, vel.y)
    last = { x: e.clientX, y: e.clientY }
  })
  const end = () => {
    if (!last) return
    last = null
    if (reducedMotion()) return
    const step = () => {
      vel.x *= 0.92
      vel.y *= 0.92
      move(vel.x, vel.y)
      if (Math.abs(vel.x) + Math.abs(vel.y) > 0.4) glide = requestAnimationFrame(step)
    }
    glide = requestAnimationFrame(step)
  }
  viewEl.addEventListener('pointerup', end)
  viewEl.addEventListener('pointercancel', end)
  viewEl.addEventListener('keydown', (e) => {
    const d: Record<string, [number, number]> = { ArrowLeft: [60, 0], ArrowRight: [-60, 0], ArrowUp: [0, 60], ArrowDown: [0, -60] }
    if (!(e.key in d)) return
    e.preventDefault()
    root.classList.add('is-used')
    move(...d[e.key])
  })
  const onResize = () => fit(true)
  const close = () => {
    release()
    cancelAnimationFrame(glide)
    window.removeEventListener('resize', onResize)
    gsap.to(root, { opacity: 0, duration: 0.3, onComplete: () => root.remove() })
  }
  root.querySelector('.pano__close')!.addEventListener('click', close)
  document.body.appendChild(root)
  fit()
  window.addEventListener('resize', onResize)
  const release = trap(root, close, root.querySelector<HTMLElement>('.pano__close'))
  gsap.fromTo(root, { opacity: 0 }, { opacity: 1, duration: 0.4 })
  // a vista entra deslizando: mostra que há mais imagem para os lados
  if (!reducedMotion()) ready(img).then(() => gsap.fromTo(pos, { x: Math.min(0, pos.x + 56) }, { x: pos.x, duration: 1.6, ease: 'power2.out', onUpdate: apply }))
  if (new URLSearchParams(location.search).has('perf')) (window as any).__pano = pos
}
