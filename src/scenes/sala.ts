import gsap from 'gsap'
import type { Ctx } from '../main'
import { seg } from '../film'
import gen from '../generated.json'
import { at } from '../timeline'
import { lines } from './hero'

// Sala: o filme chega quase parado ao keyframe 03 (c2 150–189) e fica nele. Os hotspots são marcados
// no keyframe 03 e seguem a deriva lenta da câmera (scripts/track.py). Desktop: todos visíveis, com
// entrada escalonada; o cursor ou o foco abre a ficha de cada um. Celular em pé: não cabe a sala
// inteira, então durante o repouso a câmera faz uma panorâmica da oliveira até a escada (na imagem de
// repouso inteira, 2720 px); o ponto mais perto do centro acende e a gaveta da base mostra a ficha dele,
// com "Todos os acabamentos" em lista.
const LV = seg('living')
const S = at('sala')
const ARRIVE = S.from + 80 // chega ao keyframe 03
const SHOW = S.from + 54 // hotspots começam a entrar (quadro ~300, já quase parado)
const MULLION_FRAMES = 15

type Spot = { x: number; y: number; t: string; d: string }
// px lógicos (1280 × 720) no keyframe 03
const SPOTS: Spot[] = [
  { x: 172, y: 262, t: 'Oliveira centenária', d: 'Num vaso esculpido em um bloco único de pedra; a copa passa de três metros.' },
  { x: 292, y: 196, t: 'Ripas de cumaru', d: 'Painéis de madeira maciça do piso ao forro. Filtram o sol da tarde em faixas.' },
  { x: 446, y: 272, t: 'Pé-direito de 7,40\u00A0m', d: 'Do piso ao forro, sem vigas aparentes. O mezanino corre por cima da sala.' },
  { x: 640, y: 212, t: 'Luminária de papel de arroz', d: 'Duas esferas sobrepostas, com 1,40\u00A0m de altura, presas no ponto mais alto do teto.' },
  { x: 1084, y: 468, t: 'Escada escultural em balanço', d: 'Degraus engastados na parede, sem pilar. O guarda-corpo é a própria curva da escada.' },
  { x: 760, y: 652, t: 'Travertino em placas de 1,20\u00A0m', d: 'Piso contínuo da sala ao terraço, com acabamento levigado.' },
]

const TR = gen.track.living
function trackAt(f: number) {
  const i = Math.min(TR.m.length - 1, Math.max(0, f - TR.from))
  const a = Math.floor(i)
  const b = Math.min(TR.m.length - 1, a + 1)
  const t = i - a
  return TR.m[a].map((v: number, k: number) => v + (TR.m[b][k] - v) * t)
}
const clamp01 = (x: number) => Math.min(1, Math.max(0, x))
const inOut = gsap.parseEase('sine.inOut')
const pad2 = (n: number) => String(n).padStart(2, '0')

export function sala(ctx: Ctx) {
  const { tl, film, reduced } = ctx
  const root = document.querySelector<HTMLElement>('.s-sala')!
  const list = root.querySelector<HTMLElement>('.spots')!
  const hint = root.querySelector<HTMLElement>('.spots__hint')!
  const sheet = root.querySelector<HTMLElement>('.s-sala__sheet')!
  const nowN = sheet.querySelector<HTMLElement>('[data-now-n]')!
  const nowT = sheet.querySelector<HTMLElement>('[data-now-t]')!
  const nowD = sheet.querySelector<HTMLElement>('[data-now-d]')!
  const allBtn = sheet.querySelector<HTMLButtonElement>('.sala-sheet__all')!
  const allList = sheet.querySelector<HTMLElement>('.sala-sheet__list')!
  const fine = window.matchMedia('(hover: hover) and (pointer: fine)').matches

  // Monta os pontos: botão (alvo de 44 px) + ficha ligada por aria-controls
  list.innerHTML = SPOTS.map(
    (s, i) => `<li class="spot" data-i="${i}" data-side="${s.x > 760 ? 'l' : 'r'}">
      <button type="button" class="spot__dot" aria-expanded="false" aria-controls="spot-${i}"><span class="visually-hidden">${s.t}</span></button>
      <div class="spot__card" id="spot-${i}" hidden><p class="spot__n">${pad2(i + 1)}</p><p class="spot__t">${s.t}</p><p class="spot__d">${s.d}</p></div>
    </li>`,
  ).join('')
  allList.innerHTML = SPOTS.map((s, i) => `<li><span class="spot__n">${pad2(i + 1)}</span><span><b>${s.t}.</b> ${s.d}</span></li>`).join('')
  const items = [...list.querySelectorAll<HTMLElement>('.spot')]
  const dots = items.map((li) => li.querySelector<HTMLButtonElement>('.spot__dot')!)
  const cards = items.map((li) => li.querySelector<HTMLElement>('.spot__card')!)

  // Ficha aberta (desktop: uma por vez; o clique fixa, o cursor só mostra enquanto está em cima)
  let pinned = -1
  const open = (i: number, on: boolean) => {
    cards[i].hidden = !on
    dots[i].setAttribute('aria-expanded', String(on))
    items[i].classList.toggle('is-open', on)
  }
  const closeAll = (except = -1) => cards.forEach((_, i) => i !== except && open(i, false))
  let now = 0
  let touched = false // a pessoa já mexeu em algum ponto (some a dica e a ficha automática)
  const setNow = (i: number) => {
    now = i
    nowN.textContent = `${pad2(i + 1)} de ${pad2(SPOTS.length)}${touched ? '' : ' · toque nos pontos da imagem'}`
    nowT.textContent = SPOTS[i].t
    nowD.textContent = SPOTS[i].d
    items.forEach((li, k) => li.classList.toggle('is-now', k === i))
  }
  setNow(0)
  const sheetMode = () => window.matchMedia('(max-width: 760px)').matches
  dots.forEach((b, i) => {
    b.addEventListener('click', () => {
      if (sheetMode()) {
        setNow(i)
        tapped = i
        touched = true
        return
      }
      touched = true
      const on = pinned !== i
      closeAll(on ? i : -1)
      pinned = on ? i : -1
      open(i, on)
    })
    if (fine) {
      items[i].addEventListener('pointerenter', () => {
        if (pinned >= 0 || sheetMode()) return
        touched = true
        closeAll(i)
        open(i, true)
      })
      items[i].addEventListener('pointerleave', () => pinned < 0 && !sheetMode() && open(i, false))
    }
    b.addEventListener('focus', () => {
      if (sheetMode()) return setNow(i)
      if (pinned < 0) {
        closeAll(i)
        open(i, true)
      }
    })
    b.addEventListener('blur', (e) => {
      if (pinned < 0 && !items[i].contains(e.relatedTarget as Node)) open(i, false)
    })
  })
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return
    if (pinned >= 0) dots[pinned].focus()
    pinned = -1
    closeAll()
  })
  document.addEventListener('pointerdown', (e) => {
    if (pinned >= 0 && !items[pinned].contains(e.target as Node)) {
      pinned = -1
      closeAll()
    }
  })
  allBtn.addEventListener('click', () => {
    const on = !!allList.hidden
    allList.hidden = !on
    allBtn.setAttribute('aria-expanded', String(on))
    allBtn.textContent = on ? 'Fechar a lista' : 'Todos os acabamentos'
    sheet.classList.toggle('is-full', on)
  })

  // Posição de cada ponto na tela (quadro atual + rastreio da câmera)
  let tapped = -1
  const place = (f: number) => {
    const r = film.rect()
    const m = trackAt(Math.min(LV.to, f))
    let best = -1
    let bestD = Infinity
    SPOTS.forEach((s, i) => {
      const x = r.x + (m[0] * s.x + m[1] * s.y + m[2]) * r.s
      const y = r.y + (m[3] * s.x + m[4] * s.y + m[5]) * r.s
      items[i].style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0)`
      const inside = x > 14 && x < film.w - 14 && y > 70 && y < film.h - 14
      items[i].classList.toggle('is-off', !inside)
      const d = Math.abs(x - film.w / 2) + Math.abs(y - film.h * 0.42) * 0.3
      if (inside && d < bestD) (bestD = d), (best = i)
    })
    return best
  }

  if (reduced) {
    // seção estática: a imagem em cover; os pontos sobre ela, todos visíveis
    const placeReduced = () => {
      const box = root.getBoundingClientRect()
      const s = Math.max(box.width / 1280, box.height / 720)
      const ox = (box.width - 1280 * s) / 2
      const oy = (box.height - 720 * s) / 2
      SPOTS.forEach((p, i) => {
        const x = ox + p.x * s
        const y = oy + p.y * s
        items[i].style.transform = `translate3d(${x}px, ${y}px, 0)`
        items[i].classList.toggle('is-off', x < 14 || x > box.width - 14)
      })
    }
    window.addEventListener('resize', placeReduced)
    requestAnimationFrame(placeReduced)
    return
  }

  // Filme: a sala chega ao repouso e fica parada até a lazer começar
  tl.fromTo(film, { frame: LV.from + MULLION_FRAMES }, { frame: LV.to, duration: ARRIVE - S.from, ease: 'sine.out', immediateRender: false }, S.from)

  const title = root.querySelector<HTMLElement>('.s-sala__title')!
  const ls = lines(title, ctx.mobile)
  const lede = root.querySelector('.lede')!
  const veil = root.querySelector('.veil')!
  gsap.set(ls, { yPercent: 150 })
  tl.set(root, { visibility: 'visible' }, S.from + 2)
  tl.fromTo(veil, { autoAlpha: 0 }, { autoAlpha: 1, duration: 10, immediateRender: false }, S.from + 2)
  tl.fromTo(ls, { yPercent: 150 }, { yPercent: 0, duration: 16, ease: 'power3.out', stagger: 3, immediateRender: false }, S.from + 6)
  tl.fromTo(lede, { autoAlpha: 0, y: 12 }, { autoAlpha: 1, y: 0, duration: 12, ease: 'power2.out', immediateRender: false }, S.from + 16)
  tl.to(ls, { yPercent: -150, autoAlpha: 0, duration: 10, ease: 'power2.in', stagger: 2 }, SHOW - 10)
  tl.to([lede, veil], { autoAlpha: 0, duration: 8 }, SHOW - 8)
  tl.set(root, { visibility: 'hidden' }, S.to + 6)

  // Pontos: entram escalonados, saem juntos quando a câmera volta a andar
  const IN = 3.5
  // Descoberta: cada ponto dá um pulso ao terminar de entrar (só na primeira vez); no desktop, a ficha
  // da luminária abre sozinha por um instante quando todos já entraram (no modo gravação, por posição
  // do scroll, para o vídeo ser determinístico)
  const hello = new Set<number>()
  const AUTO = 3 // luminária, no centro do quadro
  const AUTO_AT = SHOW + (SPOTS.length - 1) * IN + 10
  let autoDone = false
  let autoOpen = false
  const auto = (on: boolean) => {
    if (on === autoOpen) return
    autoOpen = on
    if (on && (pinned >= 0 || touched || cards.some((c) => !c.hidden))) return
    open(AUTO, on)
  }
  let panning = false
  ctx.on((v) => {
    const vis = v >= SHOW && v < S.to + 6
    list.style.visibility = vis ? 'visible' : 'hidden'
    hint.style.visibility = vis ? 'visible' : 'hidden'
    if (!vis) {
      if (pinned >= 0 || cards.some((c) => !c.hidden)) (pinned = -1), closeAll()
    }
    // panorâmica em pé (no repouso), sobre a imagem de repouso inteira
    if (film.portrait) {
      const f0 = film.portraitFx(LV.to)
      const P0 = ARRIVE
      const P1 = P0 + 12
      const P2 = S.to - 10
      if (v >= P0 && v < S.to) {
        const fx =
          v < P1 ? f0 + (0.17 - f0) * inOut((v - P0) / (P1 - P0)) : v < P2 ? 0.17 + (0.72 - 0.17) * inOut((v - P1) / (P2 - P1)) : 0.72 + (f0 - 0.72) * inOut((v - P2) / (S.to - P2))
        Object.assign(film.cam, { free: true, fx, sx: 0.5 })
        panning = true
      } else if (panning) {
        // fora do repouso (inclusive num salto do scroll): a câmera volta a seguir o recorte
        Object.assign(film.cam, { free: false, fx: 0.5, sx: 0.5 })
        panning = false
      }
    }
    if (!vis) return
    const out = clamp01((v - (S.to - 4)) / 8)
    items.forEach((li, i) => {
      const a = clamp01((v - SHOW - i * IN) / 6) * (1 - out)
      li.style.opacity = String(a)
      li.style.setProperty('--in', String(a))
      if (a >= 1 && !hello.has(i)) {
        hello.add(i)
        li.classList.add('is-hello')
        setTimeout(() => li.classList.remove('is-hello'), 1900)
      }
    })
    if (!sheetMode()) {
      if (ctx.rec) auto(v >= AUTO_AT && v < AUTO_AT + 18 && out === 0)
      else if (!autoDone && v >= AUTO_AT && v < S.to - 6) {
        autoDone = true
        auto(true)
        setTimeout(() => auto(false), 2600)
      }
    }
    hint.style.opacity = String(clamp01((v - SHOW - 6) / 8) * (1 - out))
    sheet.style.opacity = String(clamp01((v - SHOW) / 6) * (1 - out))
    const best = place(film.frame)
    // em pé, o ponto mais perto do centro acende sozinho (um toque fixa até a câmera trocar de ponto)
    if (sheetMode() && best >= 0 && best !== now && best !== tapped) {
      tapped = -1
      setNow(best)
    }
  })
  window.addEventListener('resize', () => place(film.frame))
}
