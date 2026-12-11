// Etapa 2, planta em 3D: o painel que se abre da faixa do andar (T2) e ocupa a tela.
// O poster da planta aparece primeiro; a cena 3D (src/explore/scene.ts, com o Three.js) é importada
// só aqui, depois do clique, e entra por cima quando o primeiro quadro está desenhado.
// Sem WebGL, com "reduzir movimento" ou com placa fraca o painel fica no poster, e os ambientes viram
// uma lista de botões: nada do que a planta oferece se perde.
import gsap from 'gsap'
import { fitOpsz } from '../opsz'
import { deTypo, AMBS, PLANS, TYPOS, ambOf, ord, type AmbKey, type Room, type TypoKey } from './data'
import plantas from '../plantas.json'
import { announce, el, picture, ready, reducedMotion, trap } from './dom'
import { unfold, type Box } from './fx'
import { openRooms } from './rooms'
import type { LevelMode, SceneApi, Spot } from './scene'
import { clock, lightAt, sunAt } from './sun'

const small = () => matchMedia('(max-width: 760px)').matches
// nome publicado de cada modelo e poster, com o hash do conteúdo (scripts/build_plans.py)
const FILES = plantas as Record<TypoKey, { glb: string; poster: string }>
const poster = (typo: TypoKey) => `${FILES[typo].poster}${small() ? '-m' : ''}`
const warmed = new Set<string>()

/** Prefetch leve no hover do botão: só o poster (dezenas de KB). O 3D espera o clique. */
export function warmPlan(typo: TypoKey) {
  if (warmed.has(typo)) return
  warmed.add(typo)
  const probe = document.createElement('canvas')
  const avif = probe.toDataURL('image/avif').startsWith('data:image/avif')
  new Image().src = `${poster(typo)}.${avif ? 'avif' : 'webp'}`
}

/** A placa aguenta a planta em 3D? (sem WebGL, renderização por software ou pouca memória: poster) */
function canRender(): boolean {
  const p = new URLSearchParams(location.search)
  if (p.has('gl')) return p.get('gl') !== '0'
  if (reducedMotion()) return false
  if ((navigator as any).connection?.saveData) return false
  if (((navigator as any).deviceMemory ?? 8) < 4) return false
  try {
    const c = document.createElement('canvas')
    const gl = c.getContext('webgl2', { failIfMajorPerformanceCaveat: true }) as WebGL2RenderingContext | null
    if (!gl) return false
    const info = gl.getExtension('WEBGL_debug_renderer_info')
    const name = info ? String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL)) : ''
    gl.getExtension('WEBGL_lose_context')?.loseContext()
    return !/swiftshader|llvmpipe|software|basic render/i.test(name)
  } catch {
    return false
  }
}

export type PlanOpts = { typo: TypoKey; floor: number; from: Box; zoom?: HTMLElement; night?: boolean }

export function openPlan(o: PlanOpts) {
  const reduced = reducedMotion()
  const typo = TYPOS[o.typo]
  const plan = PLANS[o.typo]
  const duplex = plan.levels.length > 1
  const use3d = canRender()
  const rooms: { room: Room; level: number }[] = plan.levels.flatMap((l, i) => l.rooms.map((room) => ({ room, level: i })))
  const spotsData = rooms.filter((r) => ambOf(r.room))
  const total = typo.area

  const root = el(`
<div class="pl" role="dialog" aria-modal="true" aria-labelledby="pl-title" data-mode="${use3d ? '3d' : 'poster'}">
  <div class="pl__stage">
    <div class="pl__poster">${picture(poster(o.typo), use3d ? '' : `Planta ${deTypo(typo)} em perspectiva, com os ambientes mobiliados`, 'pl__img')}</div>
    ${use3d ? `<canvas class="pl__canvas" tabindex="0" role="img" aria-label="Planta em 3D ${deTypo(typo)}. Arraste para girar, use a roda ou a pinça para aproximar. Os ambientes estão nos botões a seguir."></canvas>` : ''}
    <div class="pl__spots"></div>
  </div>
  <i class="rim rim--t" aria-hidden="true"></i><i class="rim rim--b" aria-hidden="true"></i>
  <header class="pl__top">
    <div>
      <p class="ex__eyebrow">Planta · ${typo.name} · ${total}</p>
      <h2 id="pl-title" class="display pl__title">${duplex ? `${ord(typo.floors[0])} e ${ord(typo.floors[1])}` : ord(o.floor)} <em>pavimento${duplex ? 's' : ''}.</em></h2>
      <div class="pl__notes">
        <p class="pl__hint" aria-hidden="true">${small() ? 'Um dedo gira · dois aproximam' : 'Arraste para girar · role para aproximar'}</p>
        <p class="pl__status" role="status"></p>
      </div>
    </div>
    <button type="button" class="ex__close pl__close" aria-label="Voltar à fachada"><span>Voltar à fachada</span><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg></button>
  </header>
  <p class="pl__tip" aria-hidden="true"><b></b><span></span></p>
  <div class="pl__bar">
    ${
      use3d
        ? `<div class="pl__group">
      <span class="pl__label" id="pl-mob">Mobília</span>
      <div class="tog" role="radiogroup" aria-labelledby="pl-mob">
        <button type="button" role="radio" aria-checked="true" data-furn="1">Mobiliada</button>
        <button type="button" role="radio" aria-checked="false" tabindex="-1" data-furn="0">Vazia</button>
      </div>
    </div>
    ${
      duplex
        ? `<div class="pl__group">
      <span class="pl__label" id="pl-lvl">Pavimento</span>
      <div class="tog" role="radiogroup" aria-labelledby="pl-lvl">
        <button type="button" role="radio" aria-checked="true" data-level="all">Duplex</button>
        <button type="button" role="radio" aria-checked="false" tabindex="-1" data-level="0">${ord(typo.floors[0])}</button>
        <button type="button" role="radio" aria-checked="false" tabindex="-1" data-level="1">${ord(typo.floors[1])}</button>
      </div>
    </div>`
        : ''
    }
    <div class="pl__group pl__sun">
      <label class="pl__label" for="pl-hour">Luz do dia <output for="pl-hour"></output></label>
      <div class="sun">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 18h18M7 18a5 5 0 0110 0M12 7v3M5.6 10.6l2 2M18.4 10.6l-2 2" /></svg>
        <input id="pl-hour" type="range" min="6" max="19" step="0.25" value="16.5" />
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M19 14.5A7.5 7.5 0 019.5 5a7.5 7.5 0 109.5 9.5z" /></svg>
      </div>
    </div>`
        : `<p class="pl__note">Planta em imagem: neste aparelho a versão em 3D fica desligada.</p>`
    }
    <div class="pl__group pl__rooms">
      <span class="pl__label" id="pl-amb">Ambientes</span>
      <div class="pl__list" role="group" aria-labelledby="pl-amb">
        ${AMBS.filter((a) => spotsData.some((s) => s.room.name === a.key)).map((a) => `<button type="button" class="chipb" data-amb="${a.key}">${a.label}</button>`).join('')}
      </div>
    </div>
  </div>
  <p class="visually-hidden" aria-live="polite" data-live></p>
</div>`)
  const q = <T extends Element = HTMLElement>(s: string) => root.querySelector<T>(s)!
  const live = q('[data-live]')
  const status = q('.pl__status')
  const tip = q('.pl__tip')
  const spotsEl = q('.pl__spots')
  let api: SceneApi | undefined
  let closed = false

  // ---- hotspots (seguem a planta em 3D; no poster ficam só os botões da barra)
  const openAmb = (key: string, back?: HTMLElement) => (back?.focus({ preventScroll: true }), openRooms({ start: key as AmbKey, typo: o.typo }))
  const spots: Spot[] = use3d
    ? spotsData.map(({ room, level }) => {
        const a = AMBS.find((x) => x.key === room.name)!
        const b = el<HTMLButtonElement>(`<button type="button" class="pspot" tabindex="-1" aria-hidden="true"><i></i><span>${a.label}</span></button>`)
        // no celular o ponto vem sem o nome: o primeiro toque mostra o nome, o segundo abre o ambiente
        b.addEventListener('click', () => {
          if (small() && !b.classList.contains('is-named')) {
            spotsEl.querySelectorAll('.is-named').forEach((x) => x.classList.remove('is-named'))
            return b.classList.add('is-named')
          }
          openAmb(a.key, root.querySelector<HTMLElement>(`[data-amb="${a.key}"]`)!)
        })
        spotsEl.appendChild(b)
        return { el: b, room, level }
      })
    : []
  root.querySelectorAll<HTMLButtonElement>('[data-amb]').forEach((b) => b.addEventListener('click', () => openAmb(b.dataset.amb!)))

  // ---- grupos de opção (rádio com setas)
  const radio = (sel: string, on: (b: HTMLButtonElement) => void) => {
    const items = [...root.querySelectorAll<HTMLButtonElement>(sel)]
    const set = (b: HTMLButtonElement) => {
      items.forEach((i) => {
        i.setAttribute('aria-checked', String(i === b))
        i.tabIndex = i === b ? 0 : -1
      })
      on(b)
    }
    items.forEach((b, i) => {
      b.addEventListener('click', () => b.getAttribute('aria-checked') !== 'true' && set(b))
      b.addEventListener('keydown', (e) => {
        const d = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0
        if (!d) return
        e.preventDefault()
        const n = items[(i + d + items.length) % items.length]
        n.focus()
        set(n)
      })
    })
  }
  radio('[data-furn]', (b) => {
    api?.setFurnished(b.dataset.furn === '1')
    announce(live, b.dataset.furn === '1' ? 'Planta mobiliada.' : 'Planta vazia.')
  })
  radio('[data-level]', (b) => {
    api?.setLevels(b.dataset.level as LevelMode)
    announce(live, b.dataset.level === 'all' ? 'Os dois pavimentos.' : `${b.textContent} pavimento.`)
  })

  // ---- luz do dia
  const hour = root.querySelector<HTMLInputElement>('#pl-hour')
  const out = root.querySelector<HTMLOutputElement>('.pl__sun output')
  const setHour = () => {
    if (!hour) return
    const h = Number(hour.value)
    const s = sunAt(h)
    const night = lightAt(s.el).night
    const side = s.el <= 0 ? 'sol abaixo do horizonte' : s.az < 180 ? 'sol a leste' : 'sol a oeste'
    out!.textContent = clock(h)
    hour.setAttribute('aria-valuetext', `${clock(h)}, ${side}${s.el > 0 ? `, ${Math.round(s.el)} graus de altura` : ''}`)
    hour.style.setProperty('--p', String((h - 6) / 13))
    root.dataset.tone = night ? 'night' : 'day'
    api?.setHour(h)
  }
  hour?.addEventListener('input', setHour)
  if (hour && o.night) hour.value = '19'

  // ---- nome e área sob o cursor (no toque: um toque sem arrastar)
  const canvas = root.querySelector<HTMLCanvasElement>('.pl__canvas')
  if (canvas) {
    canvas.addEventListener('pointerdown', () => spotsEl.querySelectorAll('.is-named').forEach((x) => x.classList.remove('is-named')))
    let down: { x: number; y: number } | null = null
    const show = (x: number, y: number) => {
      const r = api?.roomAt(x, y)
      if (!r) return void (tip.dataset.on = '0')
      tip.querySelector('b')!.textContent = r.label
      tip.querySelector('span')!.textContent = `${String(r.area).replace('.', ',')}\u00A0m²`
      tip.dataset.on = '1'
      const w = tip.offsetWidth
      tip.style.transform = `translate3d(${Math.round(Math.min(innerWidth - w - 10, Math.max(10, x + 16)))}px, ${Math.round(Math.max(10, y - 54))}px, 0)`
    }
    canvas.addEventListener('pointermove', (e) => e.pointerType === 'mouse' && !e.buttons && show(e.clientX, e.clientY))
    canvas.addEventListener('pointerleave', () => (tip.dataset.on = '0'))
    canvas.addEventListener('pointerdown', (e) => ((down = { x: e.clientX, y: e.clientY }), (tip.dataset.on = '0')))
    canvas.addEventListener('pointerup', (e) => {
      if (down && Math.hypot(e.clientX - down.x, e.clientY - down.y) < 8 && e.pointerType !== 'mouse') show(e.clientX, e.clientY)
      down = null
    })
  }

  // ---- abrir (T2) e fechar
  // Área livre da maquete, em px da tela: do fim do título (e do aviso) ao começo da barra de controles.
  // Medida pelo layout (offset*), que não muda com as animações de entrada.
  const area = () => {
    const top = q('.pl__top')
    const head = top.firstElementChild as HTMLElement
    const notes = q('.pl__notes') // no desktop fica sob o botão de voltar; no celular, sob o título
    const y0 = top.offsetTop + Math.max(head.offsetTop + head.offsetHeight, notes.offsetTop + notes.offsetHeight) + 8
    const y1 = q('.pl__bar').offsetTop - 12
    const x = small() ? 16 : Math.round(innerWidth * 0.04)
    return { x0: x, y0, x1: innerWidth - x, y1: Math.max(y1, y0 + 140) }
  }
  const fitBar = () => {
    root.style.setProperty('--bar', `${q('.pl__bar').offsetHeight}px`)
    const a = area()
    root.style.setProperty('--a0', `${a.y0}px`)
    root.style.setProperty('--a1', `${innerHeight - a.y1}px`)
  }
  const onResize = () => (fitBar(), api?.resize())
  const close = () => {
    if (closed) return
    closed = true
    release()
    window.removeEventListener('resize', onResize)
    if (o.zoom) gsap.to(o.zoom, { scale: 1, duration: reduced ? 0 : 0.8, ease: 'power2.inOut', overwrite: 'auto', clearProps: 'scale' })
    gsap.to(root.querySelectorAll('.pl__top, .pl__bar, .pl__hint, .pl__spots'), { opacity: 0, duration: 0.2 })
    unfold(root, o.from, reduced, true).then(() => {
      api?.dispose()
      root.remove()
    })
  }
  q('.pl__close').addEventListener('click', close)
  root.addEventListener('wheel', (e) => e.preventDefault(), { passive: false })
  document.body.appendChild(root)
  fitOpsz(root)
  fitBar()
  window.addEventListener('resize', onResize)
  setHour()
  const release = trap(root, close, q('.pl__close'))
  // a fachada avança em direção à faixa enquanto o painel se abre
  if (o.zoom && !reduced) {
    const r = o.zoom.getBoundingClientRect()
    gsap.set(o.zoom, { transformOrigin: `${o.from.x + o.from.w / 2 - r.left}px ${o.from.y + o.from.h / 2 - r.top}px` })
    gsap.to(o.zoom, { scale: 1.12, duration: 1.1, ease: 'power2.inOut' })
  }
  const opened = unfold(root, o.from, reduced)
  if (!reduced) gsap.from(root.querySelectorAll('.pl__top > *, .pl__bar > *'), { y: 12, opacity: 0, duration: 0.55, ease: 'power2.out', stagger: 0.05, delay: 0.75, clearProps: 'transform,opacity' })
  announce(live, `Planta ${deTypo(typo)}, ${total}.`)

  if (!use3d || !canvas) return
  status.textContent = 'Montando a planta em 3D…'
  root.dataset.loading = '1'
  Promise.all([import('./scene'), ready(root.querySelector<HTMLImageElement>('.pl__img')), opened])
    .then(([m]) => {
      if (closed) return
      return m.createScene(canvas, FILES[o.typo].glb, plan, spots, {
        reduced,
        hour: Number(hour!.value),
        force: new URLSearchParams(location.search).get('gl') === '1',
        area,
        onFirstMove: () => root.classList.add('is-used'),
      })
    })
    .then((scene) => {
      if (!scene) return
      if (closed) return scene.dispose()
      api = scene
      status.textContent = ''
      delete root.dataset.loading
      root.dataset.ready = '1'
      if (new URLSearchParams(location.search).has('perf')) (window as any).__plan = scene
    })
    .catch(() => {
      // a cena não subiu (contexto negado, arquivo indisponível): fica o poster, com os ambientes na barra
      if (closed) return
      status.textContent = ''
      delete root.dataset.loading
      root.dataset.mode = 'poster'
      canvas.remove()
      spotsEl.remove()
      root.querySelectorAll('.pl__group:not(.pl__rooms)').forEach((g) => g.remove())
      q('.pl__hint').remove()
      fitBar()
      q('.pl__bar').insertAdjacentHTML('afterbegin', '<p class="pl__note">Planta em imagem: a versão em 3D não pôde ser aberta neste aparelho.</p>')
    })
}
