// Dados da Etapa 2: tipologia de cada pavimento, pontos de vista da torre e a vista de cada faixa de
// andares. Os números são os que o site já anuncia (src/scenes/pavimentos.ts); vagas e orientação
// completam a ficha.
import floorsJson from '../floors.json'
import plansJson from '../plans.json'
import amb from '../ambientes.json'

export type TypoKey = 'garden' | 'tipo' | 'cobertura'
export type Typo = { key: TypoKey; name: string; floors: [number, number]; area: string; suites: string; vagas: string; sol: string; extra: [string, string] }

export const TYPOS: Record<TypoKey, Typo> = {
  garden: { key: 'garden', name: 'Garden', floors: [1, 1], area: '410\u00A0m²', suites: '4', vagas: '5', sol: 'Sala e jardim ao poente', extra: ['Jardim privativo', '180\u00A0m²'] },
  tipo: { key: 'tipo', name: 'Tipo', floors: [2, 18], area: '286\u00A0m²', suites: '4', vagas: '4', sol: 'Sala ao poente, suítes ao nascente', extra: ['Unidades', '2 por andar'] },
  cobertura: { key: 'cobertura', name: 'Cobertura duplex', floors: [19, 20], area: '640\u00A0m²', suites: '5', vagas: '6', sol: 'Poente, com terraço em volta', extra: ['Piscina', 'Privativa, no terraço do 19º'] },
}
export const FLOORS = floorsJson.count
export const typoOf = (n: number): Typo => (n <= TYPOS.garden.floors[1] ? TYPOS.garden : n >= TYPOS.cobertura.floors[0] ? TYPOS.cobertura : TYPOS.tipo)
/** "da Cobertura duplex", "do Garden", "do Tipo": a preposição concorda com o nome da tipologia. */
export const deTypo = (t: Typo) => `${t.key === 'cobertura' ? 'da' : 'do'} ${t.name}`
export const ord = (n: number) => `${n}º`
/** O que se vê de cada altura (o site já diz: poente livre a partir do 8º). */
export const viewOf = (n: number) => (n === 1 ? 'Jardim e copas das árvores' : n < 8 ? 'Copas das árvores e a rua' : n < 15 ? 'Poente livre sobre o bairro' : n < 19 ? 'Poente e skyline' : 'A cidade inteira, no poente')

// ---- fachada: a torre inteira, de frente, e as faixas calibradas (scripts/calibrate_floors.py)
export const REF = { w: floorsJson.ref[0], h: floorsJson.ref[1] }
export const TOWER = { x0: floorsJson.tower[0], x1: floorsJson.tower[1] }
export const BANDS: Record<number, { y0: number; y1: number }> = Object.fromEntries(floorsJson.floors.map((f) => [f.n, { y0: f.y0, y1: f.y1 }]))
export const SERIES = floorsJson.series
export type Series = { base: string; w: { l: number; d: number; m: number } }
// entardecer, hora azul com as janelas apagadas e hora azul acesa: a mesma tomada nas três
export const FRONT = amb.tower as { day: Series; off: Series; on: Series; tall: { x: number; w: number } }

/** Retângulo do quadro lógico (1280 × 720) na tela, em cover: o mesmo cálculo de Film.rect no repouso. */
export function frameRect(vw: number, vh: number, tall: boolean) {
  const s = Math.max(vw / REF.w, vh / REF.h)
  const w = REF.w * s
  const h = REF.h * s
  const fx = tall ? (FRONT.tall.x + FRONT.tall.w / 2) / REF.w : 0.5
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

// ---- vista do andar: uma fotografia por faixa de altura (o poente fica livre a partir do 8º)
export type FloorView = { from: number; to: number; img: Series; note: string }
const FV = amb.floorviews as Record<string, Series>
export const FLOOR_VIEWS: FloorView[] = [
  { from: 1, to: 7, img: FV.baixa, note: 'copas das árvores e a rua' },
  { from: 8, to: 14, img: FV.media, note: 'os prédios do bairro na altura dos olhos' },
  { from: 15, to: FLOORS, img: FV.alta, note: 'o skyline lá embaixo, até o horizonte' },
]
export const floorView = (n: number) => FLOOR_VIEWS.find((v) => n >= v.from && n <= v.to)!

// ---- plantas e ambientes
export type Room = { name: string; kind: string; label: string; rect: number[]; area: number; floor: string; open: boolean }
export type Level = { label: string; z: number; rooms: Room[]; ops: { kind: string; a: number[]; b: number[] }[]; void?: number[]; pool?: number[] }
export type Plan = { name: string; levels: Level[]; poster?: Record<string, number[]> }
export const PLANS = plansJson as unknown as Record<TypoKey, Plan>

export type Clip = { file: string; frames: number; fps: number; cut: number | null; src: string; reverse: boolean }
export const PHOTOS = amb.photos as Record<string, Series>
export const CLIPS = amb.clips as Record<string, Clip>
export type AmbKey = 'sala' | 'cozinha' | 'suite' | 'banho' | 'terraco'
export const AMBS: { key: AmbKey; label: string; text: string; alt: string; pan: [number, number] }[] = [
  { key: 'sala', label: 'Sala', text: 'Pé-direito de 7,40\u00A0m, ripas de cumaru e a escada em balanço.', alt: 'Sala com pé-direito duplo, oliveira e escada escultural', pan: [0.3, 0.62] },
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
