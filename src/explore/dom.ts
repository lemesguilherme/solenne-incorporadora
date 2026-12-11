// Utilidades de DOM da Etapa 2: criação de elementos, imagens AVIF com reserva em WebP e a pilha de
// camadas modais (foco preso na camada de cima, Esc fecha só ela, o foco volta para quem abriu).

export function el<T extends HTMLElement = HTMLElement>(html: string): T {
  const t = document.createElement('template')
  t.innerHTML = html.trim()
  return t.content.firstElementChild as T
}

/** <picture> com AVIF e WebP (`base` sem extensão); arquivos que já têm extensão entram direto. */
export function picture(base: string, alt: string, cls = ''): string {
  const a = alt ? `alt="${alt}"` : 'alt="" aria-hidden="true"'
  if (/\.(avif|webp|jpe?g|png)$/.test(base)) return `<img class="${cls}" src="${base}" ${a} decoding="async" draggable="false" />`
  return `<picture><source srcset="${base}.avif" type="image/avif" /><img class="${cls}" src="${base}.webp" ${a} decoding="async" draggable="false" /></picture>`
}

/** Espera a imagem decodificar (nunca rejeita: uma imagem que falha não trava a transição). */
export function ready(img: HTMLImageElement | null | undefined, ms = 6000): Promise<void> {
  if (!img) return Promise.resolve()
  const done = img.complete && img.naturalWidth > 0 ? img.decode().catch(() => {}) : new Promise<void>((r) => (img.addEventListener('load', () => r(), { once: true }), img.addEventListener('error', () => r(), { once: true })))
  return Promise.race([done, new Promise<void>((r) => setTimeout(r, ms))])
}

export const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches && !new URLSearchParams(location.search).has('motion')
export const clamp = (x: number, a = 0, b = 1) => Math.min(b, Math.max(a, x))

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])'
type Layer = { root: HTMLElement; back: Element | null; close: () => void }
const stack: Layer[] = []
const visible = (e: HTMLElement) => !e.hidden && e.getClientRects().length > 0 && getComputedStyle(e).visibility !== 'hidden'

function onKey(e: KeyboardEvent) {
  const top = stack[stack.length - 1]
  if (!top) return
  if (e.key === 'Escape') {
    e.preventDefault()
    e.stopPropagation()
    top.close()
    return
  }
  if (e.key !== 'Tab') return
  const items = [...top.root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(visible)
  if (!items.length) return e.preventDefault()
  const first = items[0]
  const last = items[items.length - 1]
  const cur = document.activeElement as HTMLElement
  if (!top.root.contains(cur)) (e.preventDefault(), first.focus())
  else if (e.shiftKey && cur === first) (e.preventDefault(), last.focus())
  else if (!e.shiftKey && cur === last) (e.preventDefault(), first.focus())
}

/** Abre uma camada modal: prende o foco nela e devolve a função que a solta (o foco volta para trás). */
export function trap(root: HTMLElement, close: () => void, focus?: HTMLElement | null, back: Element | null = document.activeElement): () => void {
  const layer: Layer = { root, back, close }
  if (!stack.length) document.addEventListener('keydown', onKey, true)
  stack.forEach((l) => l.root.setAttribute('inert', '')) // as camadas de baixo (irmãs no body) ficam inertes
  stack.push(layer)
  ;(focus ?? root.querySelector<HTMLElement>(FOCUSABLE) ?? root).focus({ preventScroll: true })
  return () => {
    const i = stack.indexOf(layer)
    if (i < 0) return
    stack.splice(i, 1)
    const top = stack[stack.length - 1]
    top?.root.removeAttribute('inert')
    if (!stack.length) document.removeEventListener('keydown', onKey, true)
    if (layer.back instanceof HTMLElement && layer.back.isConnected) layer.back.focus({ preventScroll: true })
  }
}

/** Anuncia um texto para leitores de tela (região aria-live da camada). */
export function announce(region: HTMLElement, text: string) {
  region.textContent = ''
  requestAnimationFrame(() => (region.textContent = text))
}
