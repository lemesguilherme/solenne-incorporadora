// Etapa 2, ambientes: visualizador em tela cheia aberto pelos pontos da planta.
// - foto em tela cheia com um movimento lento de câmera (parado com "reduzir movimento")
// - abas dos ambientes e minimapa da planta com o ambiente ativo
// - onde existe a passagem filmada (sala ↔ terraço, sala ↔ cozinha, suíte ↔ banho) a troca de aba toca
//   o filme do percurso; a volta é o mesmo filme de trás para a frente (um arquivo próprio: os navegadores
//   não tocam vídeo ao contrário com fluidez). Duas passagens têm uma emenda: no instante dela um
//   montante cruza a tela, e o corte acontece atrás dele.
// - nos outros pares, o óculo (T3)
// Os filmes só começam a baixar na primeira troca que os usa (preload="none").
import gsap from 'gsap'
import { AMBS, CLIPS, PHOTOS, PLANS, pick, type AmbKey, type TypoKey } from './data'
import { announce, el, picture, ready, reducedMotion, trap } from './dom'
import { mullion, oculus } from './fx'

export type RoomsOpts = { start: AmbKey; typo: TypoKey }
const RATE = 1.6 // os percursos foram filmados devagar: tocados a 1,6×, duram de 3,5 a 5 s

export function openRooms(o: RoomsOpts) {
  const reduced = reducedMotion()
  const small = matchMedia('(max-width: 760px)').matches
  const saver = !!(navigator as any).connection?.saveData
  const plan = PLANS[o.typo]
  const where = (k: AmbKey) => {
    for (const [i, l] of plan.levels.entries()) {
      const room = l.rooms.find((r) => r.name === k)
      if (room) return { level: i, room }
    }
    return null
  }
  const keys = AMBS.filter((a) => where(a.key))

  const root = el(`
<div class="rm" role="dialog" aria-modal="true" aria-label="Ambientes">
  <div class="rm__stage">
    <video class="rm__video" playsinline muted preload="none" aria-hidden="true" tabindex="-1" hidden></video>
    <div class="ex__ring" aria-hidden="true"></div>
    <div class="rm__bar" aria-hidden="true"></div>
  </div>
  <div class="rm__shade" aria-hidden="true"></div>
  <header class="rm__top">
    <div class="rm__tabs" role="tablist" aria-label="Ambientes">
      ${keys.map((a) => `<button type="button" role="tab" id="rm-tab-${a.key}" aria-controls="rm-panel" aria-selected="false" tabindex="-1" data-amb="${a.key}">${a.label}</button>`).join('')}
    </div>
    <button type="button" class="ex__close rm__close" aria-label="Voltar à planta"><span>Voltar à planta</span><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg></button>
  </header>
  <div class="rm__foot" id="rm-panel" role="tabpanel">
    <div class="rm__cap">
      <p class="ex__eyebrow" data-r="where"></p>
      <h2 class="display rm__title" data-r="title"></h2>
      <p class="rm__text" data-r="text"></p>
      ${o.typo === 'cobertura' ? '' : '<p class="rm__ref">Imagens da cobertura, como referência de acabamento.</p>'}
    </div>
    <div class="rm__map" aria-hidden="true"><svg></svg><p data-r="lvl"></p></div>
  </div>
  <p class="visually-hidden" aria-live="polite" data-live></p>
</div>`)
  const q = <T extends Element = HTMLElement>(s: string) => root.querySelector<T>(s)!
  const stage = q('.rm__stage')
  const video = q<HTMLVideoElement>('.rm__video')
  const ring = q('.ex__ring')
  const bar = q('.rm__bar')
  const live = q('[data-live]')
  const tabs = [...root.querySelectorAll<HTMLButtonElement>('[role="tab"]')]
  const map = q<SVGSVGElement>('.rm__map svg')
  let cur: AmbKey | null = null
  let busy = false
  let closed = false
  let drift: gsap.core.Tween | undefined

  // ---- fotos: uma camada por ambiente, criada na primeira vez
  const layers = new Map<AmbKey, HTMLElement>()
  const layer = (k: AmbKey) => {
    let l = layers.get(k)
    if (!l) {
      const a = AMBS.find((x) => x.key === k)!
      l = el(`<div class="rm__photo" hidden>${picture(pick(PHOTOS[k], 1.06), a.alt, 'rm__img')}</div>`)
      l.querySelector('img')!.style.objectPosition = `${a.pan[0] * 100}% ${a.pan[1] * 100}%`
      stage.insertBefore(l, video)
      layers.set(k, l)
    }
    return l
  }
  const kenBurns = (l: HTMLElement) => {
    drift?.kill()
    const img = l.querySelector('img')!
    if (reduced) return void gsap.set(img, { scale: 1 })
    drift = gsap.fromTo(img, { scale: 1.02, xPercent: -0.6 }, { scale: 1.085, xPercent: 0.6, duration: 22, ease: 'sine.inOut', yoyo: true, repeat: -1 })
  }

  // ---- minimapa
  const drawMap = (k: AmbKey) => {
    const w = where(k)!
    const lv = plan.levels[w.level]
    const xs = lv.rooms.flatMap((r) => [r.rect[0], r.rect[2]])
    const ys = lv.rooms.flatMap((r) => [r.rect[1], r.rect[3]])
    const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)]
    map.setAttribute('viewBox', `${x0 - 0.6} ${-y1 - 0.6} ${x1 - x0 + 1.2} ${y1 - y0 + 1.2}`)
    map.innerHTML = lv.rooms
      .map((r) => {
        const amb = keys.some((a) => a.key === r.name)
        return `<rect x="${r.rect[0]}" y="${-r.rect[3]}" width="${r.rect[2] - r.rect[0]}" height="${r.rect[3] - r.rect[1]}" class="${r.name === k ? 'on' : amb ? 'amb' : ''}${r.open ? ' open' : ''}" ${amb ? `data-amb="${r.name}"` : ''} />`
      })
      .join('')
    q('[data-r="lvl"]').textContent = plan.levels.length > 1 ? lv.label : plan.name ?? ''
  }
  map.addEventListener('click', (e) => {
    const k = (e.target as SVGElement).dataset?.amb as AmbKey | undefined
    if (k) go(k)
  })

  // A aba marca o destino na hora do clique; o título, a legenda e o minimapa só trocam no meio da
  // passagem, quando a imagem já está chegando ao outro ambiente: saem, trocam e entram de novo.
  const select = (k: AmbKey) => {
    tabs.forEach((t) => {
      const on = t.dataset.amb === k
      t.setAttribute('aria-selected', String(on))
      t.tabIndex = on ? 0 : -1
    })
    q('#rm-panel').setAttribute('aria-labelledby', `rm-tab-${k}`)
  }
  const lines = [...root.querySelectorAll<HTMLElement>('[data-r="where"], [data-r="title"], [data-r="text"]')]
  const mapBox = q('.rm__map')
  let capTl: gsap.core.Timeline | undefined
  const caption = (k: AmbKey, soft = false) => {
    const a = AMBS.find((x) => x.key === k)!
    const w = where(k)!
    const write = () => {
      q('[data-r="where"]').textContent = `${w.room.label} · ${String(w.room.area).replace('.', ',')}\u00A0m²`
      q('[data-r="title"]').textContent = a.label
      q('[data-r="text"]').textContent = a.text
      drawMap(k)
    }
    capTl?.progress(1).kill()
    if (!soft || reduced) return write()
    capTl = gsap
      .timeline()
      .to(lines, { autoAlpha: 0, y: -8, duration: 0.26, ease: 'power1.in', stagger: 0.03 })
      .to(mapBox, { autoAlpha: 0, duration: 0.26, ease: 'power1.in' }, 0)
      .add(write)
      .fromTo(lines, { y: 10 }, { autoAlpha: 1, y: 0, duration: 0.5, ease: 'power2.out', stagger: 0.05, clearProps: 'transform' })
      .to(mapBox, { autoAlpha: 1, duration: 0.5, ease: 'power1.out' }, '<')
  }

  // ---- filme do percurso
  const playClip = (from: AmbKey, to: AmbKey, next: HTMLElement, prev: HTMLElement, onMid: () => void) =>
    new Promise<boolean>((done) => {
      const clip = CLIPS[`${from}-${to}`]
      const size = small ? 720 : 1080
      video.innerHTML = `<source src="${clip.file}-${size}.webm" type='video/webm; codecs="av01.0.08M.08"' /><source src="${clip.file}-${size}.mp4" type="video/mp4" />`
      video.poster = ''
      video.hidden = false
      video.style.opacity = '0'
      video.load()
      let settled = false
      let covered = false
      let raf = 0
      const fail = () => {
        if (settled) return
        settled = true
        cancelAnimationFrame(raf)
        clearTimeout(timer)
        video.pause()
        video.hidden = true
        done(false)
      }
      const timer = setTimeout(fail, 7000) // rede lenta: a troca não fica esperando, vai pelo óculo
      video.addEventListener('error', fail, { once: true })
      video.addEventListener(
        'canplaythrough',
        () => {
          if (settled) return
          clearTimeout(timer)
          video.playbackRate = RATE
          video
            .play()
            .then(() => {
              root.dataset.playing = '1'
              gsap.to(video, { opacity: 1, duration: 0.3, ease: 'none' })
              // meio do percurso: a emenda, quando há; senão, a metade do filme
              const mid = clip.cut ?? (video.duration || clip.frames / clip.fps) / 2
              let told = false
              const watch = () => {
                if (settled) return
                if (!told && video.currentTime >= mid - 0.2 * RATE) {
                  told = true
                  onMid()
                }
                // a emenda: o montante leva 0,34 s para fechar; fecha 0,14 s (de filme) antes do corte e só abre depois dele
                if (clip.cut != null && !covered && video.currentTime >= clip.cut - (0.34 * RATE + 0.14)) {
                  covered = true
                  mullion(bar, false, () => new Promise<void>((r) => {
                    const wait = () => (video.currentTime >= clip.cut! + 0.06 || video.ended ? r() : requestAnimationFrame(wait))
                    wait()
                  }))
                }
                raf = requestAnimationFrame(watch)
              }
              watch()
            })
            .catch(fail)
        },
        { once: true },
      )
      video.addEventListener(
        'ended',
        () => {
          if (settled) return
          settled = true
          cancelAnimationFrame(raf)
          next.hidden = false
          prev.hidden = true
          delete root.dataset.playing
          gsap.to(video, { opacity: 0, duration: 0.6, ease: 'power1.inOut', onComplete: () => ((video.hidden = true), done(true)) })
        },
        { once: true },
      )
    })

  const go = async (k: AmbKey, first = false) => {
    if (busy || closed || k === cur) return
    busy = true
    const from = cur
    const next = layer(k)
    root.dataset.loading = '1'
    await ready(next.querySelector('img'))
    delete root.dataset.loading
    if (closed) return
    cur = k
    root.dataset.amb = k
    select(k)
    let told = false
    const tell = () => {
      if (told || closed) return
      told = true
      caption(k, !first && !!from)
    }
    announce(live, `${AMBS.find((a) => a.key === k)!.label}. ${AMBS.find((a) => a.key === k)!.text}`)
    if (first || !from) {
      next.hidden = false
    } else {
      const prev = layers.get(from)!
      drift?.pause()
      const filmed = !reduced && !saver && CLIPS[`${from}-${k}`]
      if (!(filmed && (await playClip(from, k, next, prev, tell)))) {
        stage.insertBefore(next, video)
        gsap.delayedCall(reduced ? 0 : 0.3, tell) // o óculo já passou do meio da tela
        await oculus(next, prev, ring, reduced, [0.5, 0.46])
      }
    }
    tell()
    kenBurns(next)
    busy = false
  }

  tabs.forEach((t, i) => {
    t.addEventListener('click', () => go(t.dataset.amb as AmbKey))
    t.addEventListener('keydown', (e) => {
      const j = e.key === 'ArrowRight' ? (i + 1) % tabs.length : e.key === 'ArrowLeft' ? (i - 1 + tabs.length) % tabs.length : e.key === 'Home' ? 0 : e.key === 'End' ? tabs.length - 1 : -1
      if (j < 0) return
      e.preventDefault()
      tabs[j].focus()
      go(tabs[j].dataset.amb as AmbKey)
    })
  })

  const close = () => {
    if (closed) return
    closed = true
    release()
    drift?.kill()
    video.pause()
    video.removeAttribute('src')
    video.innerHTML = ''
    video.load()
    gsap.to(root, { opacity: 0, duration: reduced ? 0.15 : 0.4, ease: 'power1.inOut', onComplete: () => root.remove() })
  }
  q('.rm__close').addEventListener('click', close)
  root.addEventListener('wheel', (e) => e.preventDefault(), { passive: false })
  document.body.appendChild(root)
  const release = trap(root, close, tabs.find((t) => t.dataset.amb === o.start) ?? tabs[0])
  gsap.fromTo(root, { opacity: 0 }, { opacity: 1, duration: reduced ? 0.15 : 0.45, ease: 'power1.out' })
  go(o.start, true)
  if (new URLSearchParams(location.search).has('perf')) (window as any).__rooms = { go, get cur() { return cur }, get busy() { return busy }, video }
}
