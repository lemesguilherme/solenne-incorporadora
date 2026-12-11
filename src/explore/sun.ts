// Posição do sol em São Paulo (lat −23,55°, lon −46,63°, UTC−3) em 21 de dezembro, por hora do relógio.
// Declinação e equação do tempo pelas fórmulas usuais (Cooper e Spencer simplificada): o erro fica em
// torno de 1°, bem abaixo do que a sombra de uma maquete mostra.
const RAD = Math.PI / 180
const LAT = -23.55
const LON = -46.63
const TZ = -3
const DAY = 355 // 21 de dezembro

export type Sun = { az: number; el: number; dir: [number, number, number] }

/** `hour`: hora do relógio (16.5 = 16h30). az: graus a partir do norte, no sentido horário; el: graus acima do horizonte.
 *  dir: vetor até o sol no espaço da cena (x = leste, y = para cima, z = sul). */
export function sunAt(hour: number): Sun {
  const decl = -23.44 * Math.cos(((RAD * 360) / 365) * (DAY + 10))
  const b = ((RAD * 360) / 364) * (DAY - 81)
  const eot = 9.87 * Math.sin(2 * b) - 7.53 * Math.cos(b) - 1.5 * Math.sin(b) // minutos
  const solar = hour + (4 * (LON - 15 * TZ) + eot) / 60
  const h = RAD * 15 * (solar - 12)
  const lat = RAD * LAT
  const d = RAD * decl
  const el = Math.asin(Math.sin(lat) * Math.sin(d) + Math.cos(lat) * Math.cos(d) * Math.cos(h))
  const az = Math.atan2(Math.sin(h), Math.cos(h) * Math.sin(lat) - Math.tan(d) * Math.cos(lat)) + Math.PI
  return { az: az / RAD, el: el / RAD, dir: [Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el)] }
}

// Luz por altura do sol: do azul antes do nascer ao âmbar rasante, ao branco quente do meio do dia.
type Key = { el: number; sun: string; sunI: number; sky: string; ground: string; hemiI: number; bg: string; lamp: number }
const KEYS: Key[] = [
  { el: -6, sun: '#7c93b8', sunI: 0, sky: '#6f8fc0', ground: '#243247', hemiI: 1.5, bg: '#0b1a2a', lamp: 1 },
  { el: -1.5, sun: '#f0a469', sunI: 0.2, sky: '#8c9cba', ground: '#3d3c44', hemiI: 1.5, bg: '#1f2c47', lamp: 0.9 },
  { el: 2.2, sun: '#f29a5c', sunI: 1.4, sky: '#c9a9a0', ground: '#7d6a62', hemiI: 1.45, bg: '#4c4052', lamp: 0.55 },
  { el: 3, sun: '#f4a05e', sunI: 1.9, sky: '#dcc3ab', ground: '#a8937c', hemiI: 1.5, bg: '#c4b29d', lamp: 0.35 },
  { el: 4, sun: '#f5a55f', sunI: 2.2, sky: '#e2cbb2', ground: '#b09a82', hemiI: 1.5, bg: '#c9b7a1', lamp: 0.3 },
  { el: 14, sun: '#f8c794', sunI: 2.9, sky: '#efe7da', ground: '#cdc1ae', hemiI: 1.9, bg: '#d3c9bc', lamp: 0 },
  { el: 35, sun: '#fdebd2', sunI: 3.2, sky: '#f2f3f3', ground: '#d6cebf', hemiI: 2.2, bg: '#d3c9bc', lamp: 0 },
  { el: 90, sun: '#fff6e8', sunI: 3.3, sky: '#f5f6f6', ground: '#dad2c4', hemiI: 2.3, bg: '#d3c9bc', lamp: 0 },
]
const hex = (c: string) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16))
const mixHex = (a: string, b: string, t: number) => {
  const x = hex(a)
  const y = hex(b)
  return '#' + x.map((v, i) => Math.round(v + (y[i] - v) * t).toString(16).padStart(2, '0')).join('')
}
export function lightAt(el: number) {
  const e = Math.min(90, Math.max(KEYS[0].el, el))
  let i = 0
  while (i < KEYS.length - 2 && e > KEYS[i + 1].el) i++
  const a = KEYS[i]
  const b = KEYS[i + 1]
  const t = (e - a.el) / (b.el - a.el)
  const n = (k: 'sunI' | 'hemiI' | 'lamp') => a[k] + (b[k] - a[k]) * t
  return { sun: mixHex(a.sun, b.sun, t), sunI: n('sunI'), sky: mixHex(a.sky, b.sky, t), ground: mixHex(a.ground, b.ground, t), hemiI: n('hemiI'), bg: mixHex(a.bg, b.bg, t), lamp: n('lamp'), night: e < 2.6 }
}
export const clock = (h: number) => `${Math.floor(h)}h${String(Math.round((h % 1) * 60)).padStart(2, '0')}`
