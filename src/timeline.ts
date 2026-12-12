// Capítulos do filme em vh de scroll (a timeline mestre usa 1 unidade = 1 vh no desktop; no toque a
// pista fica mais longa e o ScrollTrigger estica o mapeamento). `rest`: onde o capítulo assenta; é
// para onde o painel de elevador leva e onde o toque pousa. `floor`: o rótulo no painel.
export const SCENES = [
  { key: 'maquete', floor: 'T', name: 'Maquete', from: 0, to: 90, rest: 0 },
  { key: 'obra', floor: '01', name: 'A obra', from: 90, to: 240, rest: 236 },
  { key: 'pavimentos', floor: '10', name: 'Pavimentos', from: 240, to: 420, rest: 292 },
  // 470,4: o filme para exatamente no quadro 213, que é a âncora de repouso do capítulo
  { key: 'cobertura', floor: '19', name: 'Cobertura', from: 420, to: 560, rest: 470.4 },
  { key: 'sala', floor: '20', name: 'Sala', from: 560, to: 700, rest: 652 },
  { key: 'lazer', floor: 'L', name: 'Lazer', from: 700, to: 900, rest: 872 },
  { key: 'rooftop', floor: 'R', name: 'Rooftop', from: 900, to: 1020, rest: 1000 },
] as const

export const TOTAL = 1020

export type SceneKey = (typeof SCENES)[number]['key']
export const at = (key: SceneKey) => SCENES.find((s) => s.key === key)!
