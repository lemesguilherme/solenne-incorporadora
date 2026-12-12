// Sequência de quadros num <canvas> fixo, ligada ao scroll.
// O quadro é desenhado dentro de uma "câmera" animável (zoom e ponto focal), e o quadro fracionário
// mistura os dois vizinhos já carregados para o scrub ficar liso.
//
// O filme é feito de TRECHOS (src/generated.json): entre dois trechos houve um corte (os quadros com
// fantasma da fonte não entram). Nada atravessa um corte: nem a mistura de vizinhos, nem a escolha de
// um quadro próximo enquanto o certo não chegou, nem a prévia. Misturar através de um corte criaria
// justamente o fantasma que o corte tirou.
import gen from './generated.json'
import avifManifest from './avif.json'

export const FRAME_W = 1280 // unidades lógicas do quadro (os arquivos têm 1920, 1280 ou recortes)
export const FRAME_H = 720
export const SEGMENTS = gen.frames.segments
export const FRAME_COUNT: number = gen.frames.count
export const seg = (key: string) => SEGMENTS.find((s) => s.name === key)!
// Imagens de repouso (2720 px): as dos keyframes e as âncoras de repouso (`rest`, scripts/build_ancoras.py).
// `avif`: há um .avif ao lado de cada .webp (as âncoras; os nomes levam um hash do conteúdo).
export type StillDef = {
  name: string
  frame: number
  file: string
  w: number
  h: number
  avif?: boolean
  rest?: boolean
  l: { file: string; w: number; h: number }
  portrait: { file: string; x: number; w: number }
}
export const STILLS: StillDef[] = gen.stills
// Imagens fixas dos capítulos sem imagem de repouso de keyframe, no modo sem animação (data-bg-frame)
export const FIXED: StillDef[] = gen.fixed

// Grupo de cada quadro: muda só nos cortes (as emendas entre vídeos são contínuas e misturam normalmente)
const segOf: number[] = []
let group = 0
SEGMENTS.forEach((s) => {
  if (s.cut) group++
  for (let i = s.from; i <= s.to; i++) segOf[i] = group
})

export type Camera = {
  zoom: number // 1 = cover
  fx: number // ponto do quadro (0–1) …
  fy: number
  sx: number // … que fica neste ponto da tela (0–1)
  sy: number
  bg: string // cor de fundo atrás do quadro
  clamp?: boolean // false: o quadro pode ficar menor que a tela (só onde o fundo é o gesso achatado)
  free?: boolean // true: em pé, usa fx/sx da própria câmera em vez de seguir o recorte do assunto
  edge?: number // px da tela: à direita dele o quadro some no fundo (degradê de EDGE_FEATHER px antes)
}
const EDGE_FEATHER = 160

const pad = (i: number) => String(i).padStart(4, '0')
// Séries de quadros: 1280 (celular deitado, tablet e a carga inicial), 1920 (desktop) e 2560 (telas
// em que o quadro ocupa mais de ~2100 px físicos: DPR 2 ou monitores grandes)
// AVIF (~28% menor que o WebP com a mesma fidelidade): só nas séries que src/avif.json marca como
// completas (quem escreve é scripts/build_avif.py, no fim) e só se o navegador decodifica; senão, WebP
const AVIF_DIRS = new Set(Object.entries(avifManifest).filter(([, done]) => done).map(([dir]) => dir))
const AVIF_1PX =
  'data:image/avif;base64,AAAAIGZ0eXBhdmlmAAAAAGF2aWZtaWYxbWlhZk1BMUIAAADrbWV0YQAAAAAAAAAhaGRscgAAAAAAAAAAcGljdAAAAAAAAAAAAAAAAAAAAAAOcGl0bQAAAAAAAQAAAB5pbG9jAAAAAEQAAAEAAQAAAAEAAAETAAAAIwAAAChpaW5mAAAAAAABAAAAGmluZmUCAAAAAAEAAGF2MDFDb2xvcgAAAABqaXBycAAAAEtpcGNvAAAAFGlzcGUAAAAAAAAAAQAAAAEAAAAQcGl4aQAAAAADCAgIAAAADGF2MUOBAAwAAAAAE2NvbHJuY2x4AAEADQAGgAAAABdpcG1hAAAAAAAAAAEAAQQBAoMEAAAAK21kYXQSAAoIGAAGiAhoNCAyFRlHh4Yhh5555oAAAJBAyRxgi+oLBw=='
export const avifSupport = new Promise<boolean>((res) => {
  const img = new Image()
  img.onload = () => res(img.naturalWidth > 0)
  img.onerror = () => res(false)
  img.src = AVIF_1PX
})
const avifOk = avifSupport.then((ok) => ok && AVIF_DIRS.size > 0)
let avif = false // nos quadros (séries completas)
let avifStills = false // nas imagens que têm .avif
export const stillUrl = (file: string, s: StillDef, ok: boolean) => (ok && s.avif ? file.replace(/\.webp$/, '.avif') : file)
// Os quadros têm cache de 1 ano com o mesmo nome. Os que foram regravados depois levam a versão na URL,
// para ninguém ficar com o quadro antigo: `flow` é o detalhe levado por fluxo óptico (scripts/fluxo.py),
// `extend` a extensão das imagens de repouso por homografia (scripts/extend_stills.py).
type Rev = { v: string; ranges: number[][] } | undefined
const REVS = [(gen as { flow?: Rev }).flow, (gen as { extend?: Rev }).extend]
export const rev = (i: number) => {
  const r = REVS.find((x) => x && x.ranges.some(([a, b]) => i >= a && i <= b))
  return r ? `?v=${r.v}` : ''
}
const src = (i: number, dir: string) => `/${dir}/${pad(i)}.${avif && AVIF_DIRS.has(dir) ? 'avif' : 'webp'}${rev(i)}`
const LARGE_PX = 2100
// Janela de carga (em quadros do filme): WIN_BASE à frente parado ou devagar, mais WIN_LOOK_S segundos
// de filme na velocidade atual, até WIN_MAX; WIN_BEHIND para trás (quem volta um pouco); WIN_NEAR em
// volta da posição sempre vem inteiro, mesmo com o passo do scroll rápido
const WIN_BASE = 24
const WIN_LOOK_S = 1.2
const WIN_MAX = 120
const WIN_BEHIND = 6
const WIN_NEAR = 6
const PARALLEL = 10
// Densidade do canvas: até MOVE_DPR em movimento; parado num repouso (a imagem-chave na tela, que tem
// resolução para isso), até REST_DPR. ?dpr=N fixa a densidade (só para medir).
const FIXED_DPR = Number(new URLSearchParams(location.search).get('dpr')) || 0
const MOVE_DPR = FIXED_DPR || 2
const REST_DPR = FIXED_DPR || 3
const REST_HOLD_MS = 250 // parado há tanto tempo antes de subir a densidade
// Âncoras de repouso: o quadro é o repouso de um capítulo, mas os vizinhos não têm o detalhe dele (a
// câmera anda rápido ali). A imagem só aparece com o filme parado ou quase: inteira a até REST_FLAT
// quadros do repouso (o scroll pousa a uma fração de quadro dele), e some com a velocidade, de REST_V0 a
// REST_V1 quadros/s. Quem passa rolando não vê a nitidez piscar; quem chega vê a mistura curta do fim
// da desaceleração.
const REST_FLAT = 0.3
const REST_V0 = 2
const REST_V1 = 8
// Celular em pé: a janela de 720 × 1080 px da fonte (em 1080 × 1620, vinda da versão ampliada 2×), com
// o centro seguindo o assunto quadro a quadro (scripts/build_frames.py). Desenhada na mesma sub-área do
// quadro lógico de onde saiu.
const PT = gen.portrait
const P = gen.previews // atlas: algumas prévias de cada trecho, numa grade `cols` × n
type Rect = { x: number; y: number; w: number; h: number }

const Tier = { None: 0, Preview: 1, Mid: 2, Full: 3 } as const
type Tier = (typeof Tier)[keyof typeof Tier]

type Still = { img?: HTMLImageElement; crop?: Rect; frame: number; full: boolean; rest: boolean }

/**
 * Máscara das transições T2, T3 e do montante: o quadro `top` (congelado) fica por cima do filme
 * dentro da região que `path` desenha (com a regra evenodd); fora dela aparece o filme. `after`
 * desenha por cima (filete, montante). `key` muda sempre que a geometria muda (o render compara).
 */
export type Mask = {
  owner: string // a cena que pôs a máscara (só ela tira)
  top: number
  path: (g: CanvasRenderingContext2D, w: number, h: number) => void
  after?: (g: CanvasRenderingContext2D, w: number, h: number) => void
  key: string
  // o quadro congelado pode crescer em volta de um ponto da tela (a câmera entrando pela abertura)
  scale?: number
  ox?: number
  oy?: number
}

export class Film {
  canvas: HTMLCanvasElement
  ctx: CanvasRenderingContext2D
  imgs: (HTMLImageElement | undefined)[] = []
  rects: (Rect | undefined)[] = [] // recorte dentro do atlas (só nas prévias)
  atlas?: HTMLImageElement
  crops: (Rect | undefined)[] = [] // área do quadro lógico que o arquivo cobre (só nos recortes em pé)
  files: string[] = [] // pasta de onde veio a versão atual de cada quadro (auditoria)
  tier: Tier[] = []
  // em pé, o repouso da sala vem inteiro (2720 px): a câmera faz uma panorâmica da oliveira à escada
  stills: Still[] = STILLS.map((s) => ({ frame: s.frame, full: s.name === 'kf03', rest: !!s.rest }))
  blankFrames = 0
  frame = 1
  prevFrame = 1
  hq = false // modo gravação: mistura sempre com o vizinho
  cam: Camera = { zoom: 1, fx: 0.5, fy: 0.5, sx: 0.5, sy: 0.5, bg: '#D9D5CD' }
  // Cortina da T1: o quadro `top` (congelado, com câmera própria) fica por cima do filme acima de uma
  // linha que sobe da base ao topo da tela. p = 0: só o `top`; p = 1: só o filme.
  wipe: { top: number; p: number; feather: number; cam?: Camera } = { top: 0, p: 0, feather: 22 }
  mask?: Mask
  dpr = 1
  w = 0
  h = 0
  dirty = true
  // O que o último render pôs no canvas (lido pelos scripts de verificação)
  drawn = { a: -1, b: -1, t: 0, still: -1, stillAlpha: 0, top: -1, file: '' }
  step: number
  portrait: boolean
  previewLog: [number, number][] = [] // [ms, quadro] de cada quadro desenhado com a prévia de 400 px
  vel = 0 // quadros/s (suavizada): orienta o pré-carregamento
  private velT = 0
  private velF = 1
  private restVel = 0
  private last = ''
  private band?: HTMLCanvasElement
  private released = false
  private moved = false // já saiu do primeiro quadro (a janela só anda depois da primeira rolagem)
  private pumpF = 1
  private pump = () => {}
  private sharp = false // canvas na densidade de repouso
  private changedAt = 0

  constructor(canvas: HTMLCanvasElement, opts: { mobile: boolean }) {
    this.canvas = canvas
    this.ctx = canvas.getContext('2d', { alpha: false, desynchronized: true })!
    this.step = opts.mobile ? 2 : 1 // no celular, um quadro sim, outro não (12 fps efetivos)
    this.portrait = opts.mobile && window.innerWidth / window.innerHeight <= 0.66
    this.resize()
  }

  resize() {
    this.dpr = Math.min(window.devicePixelRatio || 1, this.sharp ? REST_DPR : MOVE_DPR)
    this.w = window.innerWidth
    this.h = window.innerHeight
    this.canvas.width = Math.round(this.w * this.dpr)
    this.canvas.height = Math.round(this.h * this.dpr)
    this.canvas.style.width = this.w + 'px'
    this.canvas.style.height = this.h + 'px'
    this.dirty = true
  }

  /** Quadros que este aparelho carrega (no celular, só os ímpares). */
  private loads(i: number) {
    return (i - 1) % this.step === 0
  }

  /** Libera a janela de quadros (main.ts chama quando o preloader termina). */
  release() {
    this.released = true
    this.pump()
  }

  /**
   * Carga em duas fases.
   * 1) "pronto": os `firstFull` primeiros quadros (o hero), a imagem de repouso do hero e o atlas de
   *    prévias (uma imagem só, com quadros espaçados do filme inteiro). O canvas já tem o que desenhar
   *    em qualquer posição do scroll.
   * 2) depois do preloader, uma janela à frente do scroll: só os quadros que a pessoa está para ver, no
   *    sentido em que ela rola, mais longe quanto mais rápido. Com scroll rápido vêm só 1 a cada 2 ou 4
   *    quadros (o movimento já pula os outros); a prévia cobre o que ainda não chegou. Nunca o filme
   *    inteiro: cada visita baixa só o trecho que percorreu. No modo gravação (hq) vem tudo.
   */
  load(onProgress: (p: number) => void, opts: { firstFull: number }): { ready: Promise<void>; all: Promise<void> } {
    const mobile = this.step === 2
    // largura física do quadro em cover (a série é escolhida uma vez, na carga)
    const coverPx = Math.max(this.w, (this.h * FRAME_W) / FRAME_H) * this.dpr
    const fullDir = mobile ? 'frames-m' : coverPx > LARGE_PX ? 'frames-l' : 'frames'
    const fullSet: number[] = []
    for (let i = 1; i <= FRAME_COUNT; i++) if (this.loads(i)) fullSet.push(i)
    type Task = { i: number; tier: Tier } | { atlas: true } | { still: number }
    const readyQueue: Task[] = [{ atlas: true }, { still: 0 }]
    const heroTier = mobile ? Tier.Full : Tier.Mid
    for (const i of fullSet) if (i <= opts.firstFull) readyQueue.push({ i, tier: heroTier })
    const pendingFull = new Set(mobile ? fullSet.filter((i) => i > opts.firstFull) : fullSet)
    const pendingStills = new Set(this.stills.map((_, k) => k).filter((k) => k > 0))

    const need = readyQueue.length
    let readyDone = 0
    let left = fullSet.length + this.stills.length
    let resolveReady!: () => void
    let resolveAll!: () => void
    const ready = new Promise<void>((r) => (resolveReady = r))
    const all = new Promise<void>((r) => (resolveAll = r))

    const LEAD_S = 0.35
    const windowed = !this.hq
    const pickNearest = (): Task | undefined => {
      if (windowed && !this.released) return undefined // o preloader tem a rede só para ele
      const f = this.frame
      const dir = this.vel < -1 ? -1 : 1
      const speed = Math.abs(this.vel)
      // janela em quadros: nada antes da primeira rolagem (o hero parado é a imagem de repouso e os
      // quadros do "pronto"); depois, uma base à frente que cresce com a velocidade
      const ahead = !windowed ? Infinity : !this.moved ? 0 : Math.min(WIN_MAX, WIN_BASE + speed * WIN_LOOK_S)
      const behind = windowed ? WIN_BEHIND : Infinity
      // imagem de repouso a menos de ~2 s de filme (ou dentro da janela): vem antes dos quadros
      for (const k of pendingStills) {
        const d = (this.stills[k].frame - f) * dir
        if (Math.abs(d) < 48 && (!windowed || (this.moved && d >= -behind && d <= Math.max(48, ahead)))) {
          pendingStills.delete(k)
          return { still: k }
        }
      }
      // passo com scroll rápido: além dos vizinhos imediatos, só 1 a cada 2 ou 4 quadros
      const stride = !windowed ? 1 : speed > 90 ? 4 : speed > 45 ? 2 : 1
      const start = f + dir * Math.min(60, speed * LEAD_S)
      let best = -1
      let bestScore = Infinity
      for (const i of pendingFull) {
        const passed = (i - f) * dir
        if (passed > ahead || passed < -behind) continue
        if (stride > 1 && Math.abs(i - f) > WIN_NEAR && ((i - 1) / this.step) % stride) continue
        const lead = (i - start) * dir
        let score = lead >= 0 ? lead : passed >= 0 ? 12 + (start - i) * dir : -passed * (speed > 20 ? 6 : 3)
        if ((i - 1) % 4) score += 10 // do grosso para o fino: 1 a cada 4 primeiro
        if ((this.tier[i] ?? 0) >= Tier.Mid) score += 40
        if (score < bestScore) (bestScore = score), (best = i)
      }
      if (best > 0) {
        pendingFull.delete(best)
        return { i: best, tier: Tier.Full }
      }
      const k = windowed ? undefined : pendingStills.values().next().value
      if (k !== undefined) {
        pendingStills.delete(k)
        return { still: k }
      }
      return undefined
    }

    const set = (i: number, img: HTMLImageElement, tier: Tier, rect?: Rect) => {
      if ((this.tier[i] ?? Tier.None) >= tier) return // nunca troca uma versão melhor por uma pior
      this.imgs[i] = img
      this.rects[i] = rect
      this.crops[i] = undefined
      this.tier[i] = tier
      this.files[i] = rect ? 'prévia' : img.src.split('/').slice(-2, -1)[0]
      if (Math.abs(i - this.frame) < 16) this.dirty = true
    }

    // até PARALLEL pedidos ao mesmo tempo (HTTP/2); quando a janela fica sem tarefas a vaga fica livre,
    // e o render chama pump() de novo quando o quadro muda
    let active = 0
    const pump = () => {
      while (active < PARALLEL) {
        const isReadyTask = readyQueue.length > 0
        const t = readyQueue.shift() ?? pickNearest()
        if (!t) return
        active++
        start(t, isReadyTask)
      }
    }
    this.pump = pump

    const start = (t: Task, isReadyTask: boolean) => {
      const img = new Image()
      img.decoding = 'async'
      let crop = false
      if ('atlas' in t) img.src = P.file
      else if ('still' in t) {
        const s = STILLS[t.still]
        // em pé: o recorte (1530 × 2295) ou, na panorâmica da sala, a versão ampliada inteira (4080)
        img.src = stillUrl(!this.portrait ? s.file : this.stills[t.still].full ? s.l.file : s.portrait.file, s, avifStills)
      } else {
        crop = t.tier === Tier.Full && this.portrait
        img.src = crop ? src(t.i, PT.dir.slice(1)) : src(t.i, t.tier === Tier.Full ? fullDir : 'frames-m')
      }
      const finish = () => {
        if (img.naturalWidth > 0) {
          if ('atlas' in t) {
            this.atlas = img
            P.idx.forEach((i: number, k: number) => set(i, img, Tier.Preview, this.atlasRect(k)))
          } else if ('still' in t) {
            const s = STILLS[t.still]
            this.stills[t.still].img = img
            this.stills[t.still].crop = this.portrait && !this.stills[t.still].full ? { x: s.portrait.x, y: 0, w: s.portrait.w, h: FRAME_H } : undefined
            this.dirty = true
          } else {
            set(t.i, img, t.tier)
            if (crop && this.imgs[t.i] === img) this.crops[t.i] = { x: PT.x[t.i - 1], y: 0, w: PT.w, h: FRAME_H }
          }
        }
        if (isReadyTask) {
          readyDone++
          onProgress(readyDone / need)
          if (readyDone === need) resolveReady()
        }
        if (!('atlas' in t) && !('tier' in t && t.tier !== Tier.Full) && --left === 0) resolveAll()
        active--
        pump()
      }
      img.decode().then(finish, finish)
    }
    // começa depois do teste de AVIF (um data URI de 1 px: alguns ms)
    Promise.all([avifOk, avifSupport]).then(([frames, stills]) => {
      avif = frames
      avifStills = stills
      pump()
    })
    return { ready, all }
  }

  private atlasRect(k: number): Rect {
    return { x: (k % P.cols) * P.w, y: Math.floor(k / P.cols) * P.h, w: P.w, h: P.h }
  }

  private draw(img: HTMLImageElement, r: Rect & { s: number }, atlas?: Rect, crop?: Rect) {
    if (atlas) this.ctx.drawImage(img, atlas.x, atlas.y, atlas.w, atlas.h, r.x, r.y, r.w, r.h)
    else if (crop) {
      const sc = r.w / FRAME_W
      this.ctx.drawImage(img, r.x + crop.x * sc, r.y + crop.y * sc, crop.w * sc, crop.h * sc)
    } else this.ctx.drawImage(img, r.x, r.y, r.w, r.h)
  }

  private drawFrame(i: number, r: Rect & { s: number }) {
    this.draw(this.imgs[i]!, r, this.rects[i], this.crops[i])
  }

  /** Quadro carregado mais próximo numa direção, sem sair do trecho; -1 se não houver. */
  nearest(f: number, dir: -1 | 1, minTier: Tier = Tier.Preview, maxDist = Infinity): number {
    const i0 = dir < 0 ? Math.floor(f) : Math.ceil(f)
    const k = segOf[Math.min(FRAME_COUNT, Math.max(1, Math.round(f)))]
    for (let i = i0; i >= 1 && i <= FRAME_COUNT && Math.abs(i - i0) <= maxDist; i += dir) {
      if (segOf[i] !== k) break
      if ((this.tier[i] ?? 0) >= minTier) return i
    }
    return -1
  }

  /** Vizinhos para desenhar: um quadro completo a até ±6 vale mais que a prévia de 400 px. */
  private pair(f: number): [number, number] {
    const lo = this.nearest(f, -1, Tier.Mid, 6)
    const hi = this.nearest(f, 1, Tier.Mid, 6)
    if (lo > 0 || hi > 0) return [lo, hi]
    return [this.nearest(f, -1), this.nearest(f, 1)]
  }

  /** Auditoria: o que está sendo desenhado (px da fonte por unidade lógica e área coberta). */
  detail() {
    const d = this.drawn
    if (d.still >= 0 && d.stillAlpha > 0.5) {
      const s = this.stills[d.still]
      const c = s.crop ?? { x: 0, y: 0, w: FRAME_W, h: FRAME_H }
      return { file: 'repouso', srcPerLogical: s.img!.naturalWidth / c.w, crop: c }
    }
    const i = d.a
    if (i < 0) return null
    const c = this.rects[i]
    return {
      file: this.files[i],
      srcPerLogical: c ? c.w / FRAME_W : this.imgs[i]!.naturalWidth / (this.crops[i]?.w ?? FRAME_W),
      crop: this.crops[i] ?? { x: 0, y: 0, w: FRAME_W, h: FRAME_H },
    }
  }

  /** Retângulo do quadro na tela (px CSS), em cover. Usado também para alinhar camadas DOM. */
  rect(cam: Camera = this.cam, frame = this.frame) {
    const s = Math.max(this.w / FRAME_W, this.h / FRAME_H) * cam.zoom
    const w = FRAME_W * s
    const h = FRAME_H * s
    // em pé, a câmera segue o centro do recorte (o assunto) quadro a quadro
    const follow = this.portrait && !cam.free
    const fx = follow ? this.portraitFx(frame) : cam.fx
    const sx = follow ? 0.5 : cam.sx
    let x = sx * this.w - fx * w
    let y = cam.sy * this.h - cam.fy * h
    if (cam.clamp !== false) {
      // nunca deixa aparecer a borda do quadro
      x = Math.min(0, Math.max(this.w - w, x))
      y = Math.min(0, Math.max(this.h - h, y))
    }
    return { x, y, w, h, s }
  }

  /** Centro do recorte em pé no quadro f (fração da largura): a câmera segue o assunto no celular. */
  portraitFx(f: number) {
    const i = Math.min(FRAME_COUNT, Math.max(1, f))
    const a = Math.floor(i)
    const b = Math.min(FRAME_COUNT, a + 1)
    const xa = PT.x[a - 1]
    const xb = segOf[a] === segOf[b] ? PT.x[b - 1] : xa
    return (xa + (xb - xa) * (i - a) + PT.w / 2) / FRAME_W
  }

  render() {
    const now = performance.now()
    const dt = (now - this.velT) / 1000
    if (dt > 0 && dt < 0.25) {
      const inst = (this.frame - this.velF) / dt
      this.vel += (inst - this.vel) * Math.min(1, dt * 8)
      // para a âncora de repouso: módulo da velocidade com teto (um salto de posição não segura a imagem)
      this.restVel += (Math.min(4 * REST_V1, Math.abs(inst)) - this.restVel) * Math.min(1, dt * 8)
    } else this.vel = this.restVel = 0
    this.velT = now
    this.velF = this.frame
    if (this.frame !== this.pumpF) {
      // o quadro mudou: a janela de carga andou
      this.pumpF = this.frame
      if (Math.abs(this.frame - 1) > 0.01) this.moved = true
      this.pump()
    }
    const c = this.cam
    const wp = this.wipe
    const wc = wp.cam
    // âncora de repouso por perto: a presença dela depende da velocidade (no modo gravação, só da posição)
    const v = (this.restVel - REST_V0) / (REST_V1 - REST_V0)
    const gate = this.hq || v <= 0 ? 1 : v >= 1 ? 0 : 1 - v * v * (3 - 2 * v)
    const nearRest = this.stills.some((s) => s.rest && s.img && Math.abs(this.frame - s.frame) < 1.5)
    const key = `${nearRest ? gate.toFixed(2) : ''}|${this.frame.toFixed(3)}|${c.zoom}|${c.fx}|${c.fy}|${c.sx}|${c.sy}|${c.bg}|${c.clamp}|${c.free}|${wp.top}|${wp.p.toFixed(4)}|${wc ? `${wc.zoom}|${wc.fx}|${wc.fy}|${wc.sx}|${wc.sy}` : ''}|${c.edge ?? ''}|${this.mask ? this.mask.top + this.mask.key : ''}`
    // densidade: sobe com a imagem parada num repouso (nada mudou no canvas há REST_HOLD_MS: nem o
    // quadro, nem câmera, cortina ou máscara) e volta na primeira mudança. Trocar o tamanho do canvas
    // realoca e redesenha uma vez; o redesenho da troca não conta como mudança.
    if (key !== this.last) this.changedAt = now
    const sharp =
      !this.hq && now - this.changedAt > REST_HOLD_MS && this.stills.some((s) => s.img && Math.abs(this.frame - s.frame) < (s.rest ? REST_FLAT : 0.01))
    if (sharp !== this.sharp && REST_DPR !== MOVE_DPR && (window.devicePixelRatio || 1) > MOVE_DPR) {
      this.sharp = sharp
      this.resize()
    }
    if (!this.dirty && key === this.last) return
    this.last = key
    this.dirty = false

    const { ctx, dpr } = this
    const r = this.rect()
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.fillStyle = c.bg
    ctx.fillRect(0, 0, this.w, this.h)
    ctx.imageSmoothingQuality = 'high'

    const [lo, hi] = this.pair(this.frame)
    const a = lo > 0 ? lo : hi
    if (a < 0) {
      this.blankFrames++
      this.drawn = { a: -1, b: -1, t: 0, still: -1, stillAlpha: 0, top: -1, file: '' }
      return
    }
    const b = lo > 0 && hi > 0 && hi !== lo ? hi : -1
    const t = b > 0 ? (this.frame - lo) / (hi - lo) : 0

    const k = this.crops[a]
    if (k && (r.x + k.x * r.s > 0.5 || r.x + (k.x + k.w) * r.s < this.w - 0.5) && this.atlas) {
      // tela mais larga que o recorte em pé (girou o aparelho): a prévia preenche as laterais
      const pv = P.idx.reduce((best: number, i: number, kk: number) => (Math.abs(i - a) < Math.abs(P.idx[best] - a) ? kk : best), 0)
      this.draw(this.atlas, r, this.atlasRect(pv))
    }
    this.drawFrame(a, r)
    if (this.rects[a] && this.previewLog.length < 5000) this.previewLog.push([now, a])
    // mistura com o vizinho só com scroll lento (com scroll rápido o movimento já esconde o salto)
    const speed = Math.abs(this.frame - this.prevFrame)
    this.prevFrame = this.frame
    const blend = b > 0 && t > 0.04 && hi - lo <= 2 * this.step && (this.hq || speed < 0.35)
    if (blend) {
      ctx.globalAlpha = t
      this.drawFrame(b, r)
      ctx.globalAlpha = 1
    }

    // Imagem de repouso (2720 px): é o mesmo quadro, só com mais resolução; entra com mistura curta
    // nos últimos 1,5 quadro antes do repouso, para a troca de nitidez nunca ser um salto. A âncora de
    // repouso, além disso, só entra com o filme parado ou quase.
    let still = -1
    let alpha = 0
    this.stills.forEach((s, kk) => {
      const d = Math.abs(this.frame - s.frame)
      const al = s.rest ? Math.min(1, (1.5 - d) / (1.5 - REST_FLAT)) * gate : 1 - d / 1.5
      if (s.img && al > alpha && segOf[Math.round(this.frame)] === segOf[s.frame]) (still = kk), (alpha = al)
    })
    if (still >= 0 && alpha > 0.01) {
      const s = this.stills[still]
      ctx.globalAlpha = Math.min(1, alpha)
      this.draw(s.img!, r, undefined, s.crop)
      ctx.globalAlpha = 1
    }

    // Borda direita esmaecida (hero): a base da maquete é cortada pela borda do vídeo; em vez do corte
    // seco, o quadro some no gesso antes do painel de elevador
    if (c.edge !== undefined && c.edge < this.w) {
      const e = c.edge
      const [r0, g0, b0] = [1, 3, 5].map((k) => parseInt(c.bg.slice(k, k + 2), 16))
      const gr = ctx.createLinearGradient(e - EDGE_FEATHER, 0, e, 0)
      gr.addColorStop(0, `rgba(${r0},${g0},${b0},0)`)
      gr.addColorStop(1, c.bg)
      ctx.fillStyle = gr
      ctx.fillRect(e - EDGE_FEATHER, 0, EDGE_FEATHER, this.h)
      ctx.fillStyle = c.bg
      ctx.fillRect(e, 0, this.w - e, this.h)
    }

    // Máscara (T2, T3, montante): o quadro congelado por cima, na região da máscara. No celular nem
    // todo quadro é baixado: usa o carregado mais próximo para trás, sem sair do trecho.
    let top = -1
    const m = this.mask
    if (m && m.top > 0) {
      const ti = this.nearest(m.top, -1)
      if (ti > 0) {
        top = ti
        const rt = this.rect(c, ti)
        ctx.save()
        ctx.beginPath()
        m.path(ctx, this.w, this.h)
        ctx.clip('evenodd')
        ctx.fillStyle = c.bg
        ctx.fillRect(0, 0, this.w, this.h)
        if (m.scale && m.scale !== 1) {
          ctx.translate(m.ox ?? 0, m.oy ?? 0)
          ctx.scale(m.scale, m.scale)
          ctx.translate(-(m.ox ?? 0), -(m.oy ?? 0))
        }
        this.drawFrame(ti, rt)
        ctx.restore()
      }
      m.after?.(ctx, this.w, this.h)
    }

    // Cortina da T1: o quadro congelado por cima, acima da linha, com a borda esfumada. Usa a imagem
    // de repouso dele (2720 px) quando já chegou; a câmera é a própria da cortina.
    const ts = this.stills.find((x) => x.frame === wp.top && x.img)
    if (wp.top > 0 && wp.p < 1 && (ts || this.imgs[wp.top])) {
      top = wp.top
      const rt = this.rect(wp.cam ?? c)
      const f = wp.feather
      const line = this.h + f - wp.p * (this.h + 2 * f)
      const paint = (g: CanvasRenderingContext2D) => {
        if (ts) {
          const k = ts.crop
          if (k) g.drawImage(ts.img!, rt.x + k.x * rt.s, rt.y, k.w * rt.s, rt.h)
          else g.drawImage(ts.img!, rt.x, rt.y, rt.w, rt.h)
        } else {
          const img = this.imgs[top]!
          const rc = this.rects[top]
          const cr = this.crops[top]
          if (rc) g.drawImage(img, rc.x, rc.y, rc.w, rc.h, rt.x, rt.y, rt.w, rt.h)
          else if (cr) g.drawImage(img, rt.x + cr.x * rt.s, rt.y, cr.w * rt.s, rt.h)
          else g.drawImage(img, rt.x, rt.y, rt.w, rt.h)
        }
      }
      ctx.save()
      ctx.beginPath()
      ctx.rect(0, 0, this.w, Math.max(0, line - f))
      ctx.clip()
      ctx.fillStyle = c.bg // o gesso por trás (a maquete pode ficar menor que a tela)
      ctx.fillRect(0, 0, this.w, this.h)
      paint(ctx)
      ctx.restore()
      // faixa esfumada: o quadro de cima desenhado numa tela pequena e apagado em degradê
      const bh = Math.ceil(f * dpr)
      const band = (this.band ??= document.createElement('canvas'))
      if (band.width !== this.canvas.width || band.height !== bh) (band.width = this.canvas.width), (band.height = bh)
      const bc = band.getContext('2d')!
      bc.setTransform(dpr, 0, 0, dpr, 0, -(line - f) * dpr)
      bc.globalCompositeOperation = 'source-over'
      bc.fillStyle = c.bg
      bc.fillRect(0, line - f, this.w, f)
      bc.imageSmoothingQuality = 'high'
      paint(bc)
      bc.globalCompositeOperation = 'destination-in'
      const g = bc.createLinearGradient(0, line - f, 0, line)
      g.addColorStop(0, 'rgba(0,0,0,1)')
      g.addColorStop(1, 'rgba(0,0,0,0)')
      bc.fillStyle = g
      bc.fillRect(0, line - f, this.w, f)
      ctx.setTransform(1, 0, 0, 1, 0, 0)
      ctx.drawImage(band, 0, Math.round((line - f) * dpr))
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    }
    this.drawn = { a, b: blend ? b : -1, t, still, stillAlpha: alpha, top, file: this.files[a] }
  }
}
