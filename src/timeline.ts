// Capítulos do filme em vh de scroll (a timeline mestre usa 1 unidade = 1 vh no desktop; no toque a
// pista fica mais longa e o ScrollTrigger estica o mapeamento). `rest`: onde o capítulo assenta; é
// para onde o painel de elevador leva e onde o toque pousa. `floor`: o rótulo no painel.
export const SCENES = [
  { key: 'maquete', floor: 'T', name: 'Maquete', from: 0, to: 90, rest: 0 },
  { key: 'obra', floor: '12', name: 'A obra', from: 90, to: 240, rest: 236 },
  { key: 'pavimentos', floor: '22', name: 'Pavimentos', from: 240, to: 370, rest: 270 },
  { key: 'cobertura', floor: '23', name: 'Cobertura', from: 370, to: 500, rest: 440 },
  { key: 'sala', floor: '24', name: 'Sala', from: 500, to: 620, rest: 570 },
  { key: 'lazer', floor: 'R', name: 'Lazer', from: 620, to: 800, rest: 740 },
  { key: 'rooftop', floor: 'R', name: 'Rooftop', from: 800, to: 920, rest: 900 },
] as const

export const TOTAL = 920

export type SceneKey = (typeof SCENES)[number]['key']
export const at = (key: SceneKey) => SCENES.find((s) => s.key === key)!
