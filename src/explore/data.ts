// Dados da Etapa 2: tipologia de cada pavimento, pontos de vista da torre e a vista de cada faixa de
// andares. Os números são os que o site já anuncia (src/scenes/pavimentos.ts); vagas e orientação
// completam a ficha.
import gen from '../generated.json'
import floorsJson from '../floors.json'
import plansJson from '../plans.json'
import amb from '../ambientes.json'

export type TypoKey = 'garden' | 'tipo' | 'cobertura'
export type Typo = { key: TypoKey; name: string; floors: [number, number]; area: string; suites: string; vagas: string; sol: string; extra: [string, string] }

export const TYPOS: Record<TypoKey, Typo> = {
  garden: { key: 'garden', name: 'Garden', floors: [1, 1], area: '410 m²', suites: '4', vagas: '5', sol: 'Sala e jardim ao poente', extra: ['Jardim privativo', '180 m²'] },
  tipo: { key: 'tipo', name: 'Tipo', floors: [2, 22], area: '286 m²', suites: '4', vagas: '4', sol: 'Sala ao poente, suítes ao nascente', extra: ['Unidades', '2 por andar'] },
  cobertura: { key: 'cobertura', name: 'Cobertura duplex', floors: [23, 24], area: '640 m²', suites: '5', vagas: '6', sol: 'Poente, com terraço em volta', extra: ['Piscina', 'No 24º, privativa'] },
}
export const FLOORS = 24
export const typoOf = (n: number): Typo => (n <= 1 ? TYPOS.garden : n >= 23 ? TYPOS.cobertura : TYPOS.tipo)
export const ord = (n: number) => `${n}º`
/** O que se vê de cada altura (o site já diz: poente livre a partir do 8º). */
export const viewOf = (n: number) => (n === 1 ? 'Jardim e copas das árvores' : n < 8 ? 'Copas das árvores' : n < 17 ? 'Poente livre sobre o bairro' : n < 23 ? 'Poente e skyline' : 'A cidade inteira, no poente')

// ---- fachada: o keyframe 02 e as faixas calibradas (scripts/calibrate_floors.py)
export const REF = { w: floorsJson.ref[0], h: floorsJson.ref[1] }
export const TOWER = { x0: floorsJson.tower[0], x1: floorsJson.tower[1] }
export const BANDS: Record<number, { y0: number; y1: number }> = Object.fromEntries(floorsJson.floors.map((f) => [f.n, { y0: f.y0, y1: f.y1 }]))
export const SERIES = floorsJson.series
const KF = gen.stills.find((s) => s.name === 'kf02')!
export const FRONT = {
  day: { wide: KF.file, tall: KF.portrait.file },
  crop: { x: KF.portrait.x, w: KF.portrait.w }, // janela do recorte em pé, em x lógico
  night: amb.night,
}

/** Retângulo do quadro lógico (1280 × 720) na tela, em cover: o mesmo cálculo de Film.rect no repouso. */
export function frameRect(vw: number, vh: number, tall: boolean) {
  const s = Math.max(vw / REF.w, vh / REF.h)
  const w = REF.w * s
  const h = REF.h * s
  const fx = tall ? (FRONT.crop.x + FRONT.crop.w / 2) / REF.w : 0.5
  const x = Math.min(0, Math.max(vw - w, 0.5 * vw - fx * w))
  return { x, y: (vh - h) / 2, w, h, s }
}

// ---- pontos de vista
export type ViewKey = 'aerea' | 'rua' | 'entardecer' | 'noite'
export const VIEWS: { key: ViewKey; label: string; alt: string; pos?: string }[] = [
  { key: 'aerea', label: 'Aérea', alt: 'A torre vista do alto, com o bairro em volta', pos: '82% 40%' },
  { key: 'rua', label: 'Rua', alt: 'A torre vista da calçada, entre as árvores', pos: '52% 50%' },
  { key: 'entardecer', label: 'Entardecer', alt: 'A torre no fim da tarde' },
  { key: 'noite', label: 'Hora azul', alt: 'A torre na hora azul, com as janelas acesas' },
]
export const ALT_VIEWS = amb.views as Record<string, Series>

// ---- vista do andar: quadros reais do filme (o começo da cena 2 e o fim da cena 3), com a janela que
// combina com a altura. `box`: região da imagem (frações) por onde o panorama pode ser arrastado.
const KF4 = gen.stills.find((s) => s.name === 'kf04')!
export type FloorView = { from: number; to: number; wide: string; small: string; box: [number, number, number, number]; note: string }
export const FLOOR_VIEWS: FloorView[] = [
  { from: 1, to: 8, wide: KF.l.file, small: KF.file, box: [0, 0.52, 0.44, 1], note: 'copas das árvores e as casas do bairro' },
  { from: 9, to: 16, wide: KF.l.file, small: KF.file, box: [0, 0.27, 0.44, 0.8], note: 'o bairro e o horizonte ao poente' },
  { from: 17, to: 22, wide: KF.l.file, small: KF.file, box: [0, 0.1, 0.44, 0.62], note: 'o skyline no horizonte' },
  { from: 23, to: 24, wide: KF4.l.file, small: KF4.file, box: [0, 0.08, 1, 0.62], note: 'a cidade inteira, na hora azul' },
]
export const floorView = (n: number) => FLOOR_VIEWS.find((v) => n >= v.from && n <= v.to)!

// ---- plantas e ambientes
export type Room = { name: string; kind: string; label: string; rect: number[]; area: number; floor: string; open: boolean }
export type Level = { label: string; z: number; rooms: Room[]; ops: { kind: string; a: number[]; b: number[] }[]; void?: number[]; pool?: number[] }
export type Plan = { name: string; levels: Level[]; poster?: Record<string, number[]> }
export const PLANS = plansJson as unknown as Record<TypoKey, Plan>

export type Series = { base: string; w: { l: number; d: number; m: number } }
export type Clip = { file: string; frames: number; fps: number; cut: number | null; src: string; reverse: boolean }
export const PHOTOS = amb.photos as Record<string, Series>
export const CLIPS = amb.clips as Record<string, Clip>
export type AmbKey = 'sala' | 'cozinha' | 'suite' | 'banho' | 'terraco'
export const AMBS: { key: AmbKey; label: string; text: string; alt: string; pan: [number, number] }[] = [
  { key: 'sala', label: 'Sala', text: 'Pé-direito de 7,40 m, ripas de cumaru e a escada em balanço.', alt: 'Sala com pé-direito duplo, oliveira e escada escultural', pan: [0.3, 0.62] },
  { key: 'cozinha', label: 'Cozinha', text: 'Ilha em travertino, marcenaria em nogueira e adega climatizada.', alt: 'Cozinha integrada com ilha em travertino', pan: [0.36, 0.66] },
  { key: 'suite', label: 'Suíte', text: 'Cabeceira ripada, vidro do piso ao teto e a cidade ao fundo.', alt: 'Suíte master com cabeceira ripada em nogueira', pan: [0.34, 0.62] },
  { key: 'banho', label: 'Banho', text: 'Banheira esculpida em pedra, claraboia e bancada dupla.', alt: 'Banho master com banheira de pedra diante do vidro', pan: [0.4, 0.6] },
  { key: 'terraco', label: 'Terraço', text: 'Estar e jantar ao ar livre, na altura das oliveiras.', alt: 'Terraço com mesa, estar externo e oliveira', pan: [0.42, 0.7] },
]
/** nome do ambiente na planta → ambiente fotografado */
export const ambOf = (room: Room): AmbKey | undefined => (AMBS.some((a) => a.key === room.name) ? (room.name as AmbKey) : undefined)

/** Série de uma imagem para a tela atual: px físicos que a imagem em cover precisa (16:9). */
export function pick(s: Series, zoom = 1): string {
  const dpr = Math.min(window.devicePixelRatio || 1, 3)
  const need = Math.max(innerWidth, (innerHeight * 16) / 9) * dpr * zoom
  const coarse = matchMedia('(pointer: coarse)').matches
  const k = need > s.w.d * 1.12 && !coarse ? 'l' : need > s.w.m * 1.15 ? 'd' : 'm'
  return k === 'd' ? s.base : `${s.base}-${k}`
}
