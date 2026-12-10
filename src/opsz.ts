// Eixo óptico da Bodoni Moda (opsz 6–96) sem traço fino cintilando.
// Com `font-optical-sizing: auto` o navegador usa opsz = tamanho em px: num título de 120 px isso dá
// opsz 96, cujo traço fino tem 0,002 em = 0,24 px. Abaixo de 1 px de tela o traço vira antisserrilhado
// cinza e pisca a cada subpixel de movimento. Aqui cada título recebe o maior opsz (o mais contrastado)
// que ainda deixa o traço fino com ≥ MIN_PX px FÍSICOS no aparelho: depende do tamanho e do DPR.
// Espessura do traço fino (topo do "o", em em), medida nos arquivos em public/fonts/:
const HAIRLINE: [number, number][] = [
  [6, 0.036],
  [8, 0.029],
  [11, 0.019],
  [18, 0.012],
  [24, 0.009],
  [36, 0.005],
  [48, 0.004],
  [72, 0.003],
  [96, 0.002],
]
const MIN_PX = 1.1

export function opszFor(sizePx: number, dpr: number) {
  const need = MIN_PX / (sizePx * dpr) // espessura mínima, em em
  if (need >= HAIRLINE[0][1]) return HAIRLINE[0][0]
  for (let k = 1; k < HAIRLINE.length; k++) {
    const [o0, h0] = HAIRLINE[k - 1]
    const [o1, h1] = HAIRLINE[k]
    if (need >= h1) return Math.floor(o0 + ((h0 - need) / (h0 - h1)) * (o1 - o0))
  }
  return 96
}

/** Aplica o opsz certo a cada elemento com a classe .display (chamar de novo no resize). */
export function fitOpsz(root: ParentNode = document) {
  const dpr = window.devicePixelRatio || 1
  root.querySelectorAll<HTMLElement>('.display').forEach((el) => {
    const size = parseFloat(getComputedStyle(el).fontSize)
    el.style.setProperty('--opsz', String(opszFor(size, dpr)))
  })
}
