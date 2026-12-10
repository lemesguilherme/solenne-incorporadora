// Acabamento das aberturas das transições T2 (pavimento) e T3 (óculo). Sem isso a imagem de dentro
// parece um recorte colado sobre a de fora. Três camadas, todas desenhadas no canvas do filme por
// cima da máscara:
//   - recuo: o lado de fora (o quadro congelado) escurece um pouco conforme a abertura cresce;
//   - sombra interna: a borda faz sombra para dentro, como a espessura de uma laje ou de um forro;
//   - aro: o filete de bronze da faixa (T2) ou o aro branco de gesso da claraboia (T3).
export type Trace = (g: CanvasRenderingContext2D) => void

/** sombra suave para dentro da abertura (a sombra da região de fora, recortada pelo lado de dentro) */
export function innerShadow(g: CanvasRenderingContext2D, trace: Trace, w: number, h: number, blur: number, color: string) {
  if (blur < 0.5) return
  const dpr = g.getTransform().a
  g.save()
  g.beginPath()
  trace(g)
  g.clip()
  g.beginPath()
  g.rect(-w, -h, w * 3, h * 3)
  trace(g)
  g.shadowColor = color
  g.shadowBlur = blur * dpr
  g.fillStyle = '#000'
  g.fill('evenodd')
  g.restore()
}

/** escurece o lado de fora da abertura (o quadro congelado recua) */
export function recede(g: CanvasRenderingContext2D, trace: Trace, w: number, h: number, alpha: number, color = '20,14,8') {
  if (alpha < 0.005) return
  g.save()
  g.beginPath()
  g.rect(0, 0, w, h)
  trace(g)
  g.fillStyle = `rgba(${color},${alpha})`
  g.fill('evenodd')
  g.restore()
}

/** filete de bronze: linha escura de 2,5 px com um fio de luz por dentro */
export function bronzeRim(g: CanvasRenderingContext2D, trace: Trace, alpha: number) {
  if (alpha < 0.01) return
  g.save()
  g.globalAlpha = alpha
  g.lineJoin = 'round'
  g.beginPath()
  trace(g)
  g.strokeStyle = '#6e5236'
  g.lineWidth = 3
  g.stroke()
  g.strokeStyle = 'rgba(214,176,128,0.85)'
  g.lineWidth = 1
  g.stroke()
  g.restore()
}

/** aro de gesso da claraboia: largo e claro, com a luz vindo de cima (degradê vertical) */
export function plasterRim(g: CanvasRenderingContext2D, trace: Trace, width: number, top: number, bottom: number, alpha: number) {
  if (alpha < 0.01 || width < 0.5) return
  g.save()
  g.globalAlpha = alpha
  g.lineJoin = 'round'
  const gr = g.createLinearGradient(0, top, 0, Math.max(top + 1, bottom))
  gr.addColorStop(0, '#f6f2ea')
  gr.addColorStop(1, '#d8cfc1')
  g.beginPath()
  trace(g)
  g.strokeStyle = gr
  g.lineWidth = width
  g.stroke()
  // a quina de dentro do aro, mais escura: dá espessura
  g.strokeStyle = 'rgba(120,104,84,0.35)'
  g.lineWidth = 1
  g.stroke()
  g.restore()
}
