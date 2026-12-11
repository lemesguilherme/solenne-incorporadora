// Checagem de fluidez: build de produção, modo normal (Lenis + preloader), rola o filme inteiro
// com a roda do mouse e mede o intervalo entre quadros (rAF) e as tarefas longas (> 50 ms).
// Uso: npm run build && node scripts/perf.mjs [--mobile | --dpr2]
import { preview } from 'vite'
import { chromium } from 'playwright'

const mobile = process.argv.includes('--mobile')
const dpr2 = process.argv.includes('--dpr2') // MacBook 1440 × 900 @2 (série de 2560)
const server = await preview({ preview: { port: 4322, strictPort: true }, logLevel: 'warn' })
const gpu = process.argv.includes('--gpu')
const browser = await chromium.launch(
  gpu
    ? { channel: 'chromium', args: ['--ignore-gpu-blocklist', '--enable-gpu', '--use-angle=d3d11'] }
    : { args: ['--ignore-gpu-blocklist', '--enable-gpu-rasterization'] },
)
const page = await browser.newPage(
  mobile
    ? { viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true }
    : dpr2
      ? { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 }
      : { viewport: { width: 1920, height: 1080 } },
)
if (mobile) {
  // aproxima um celular intermediário: CPU 4× mais lenta
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 })
}
const dprArg = process.argv.find((a) => a.startsWith('--dpr='))
await page.goto(`http://localhost:4322/?perf${dprArg ? '&dpr=' + dprArg.slice(6) : ''}`)
await page.waitForFunction(() => !document.body.classList.contains('is-loading'), null, { timeout: 60000 })
await page.waitForTimeout(1500)

await page.evaluate(() => {
  window.__perf = { deltas: [], long: 0, last: 0, on: true }
  const loop = (t) => {
    const p = window.__perf
    if (p.last) p.deltas.push(t - p.last)
    p.last = t
    if (p.on) requestAnimationFrame(loop)
  }
  requestAnimationFrame(loop)
  new PerformanceObserver((l) => (window.__perf.long += l.getEntries().length)).observe({ type: 'longtask', buffered: false })
})

// rola a pista inteira em ~14 s (≈ 75 vh/s, um scroll decidido de quem está gravando)
const track = await page.evaluate(() => document.querySelector('.track').offsetHeight - innerHeight)
const steps = 280
for (let i = 0; i < steps; i++) {
  if (mobile) await page.evaluate((d) => window.scrollBy(0, d), track / steps)
  else await page.mouse.wheel(0, track / steps / 0.9)
  await page.waitForTimeout(50)
}
await page.waitForTimeout(1200)

const r = await page.evaluate(() => {
  const p = window.__perf
  p.on = false
  const d = p.deltas.slice(5).sort((a, b) => a - b)
  const q = (x) => d[Math.min(d.length - 1, Math.floor(x * d.length))]
  const over = (ms) => d.filter((v) => v > ms).length
  return {
    n: d.length,
    p50: q(0.5),
    p95: q(0.95),
    p99: q(0.99),
    over20: over(20),
    over33: over(33.4),
    fps: 1000 / (d.reduce((a, b) => a + b, 0) / d.length),
    long: p.long,
    gpu: (() => {
      const gl = document.createElement('canvas').getContext('webgl')
      const ext = gl && gl.getExtension('WEBGL_debug_renderer_info')
      return ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : 'desconhecido'
    })(),
    render: (() => {
      const t = (window.__renderTimes || []).filter((v) => v > 0.05).sort((a, b) => a - b)
      return t.length ? { n: t.length, p50: t[Math.floor(t.length / 2)], p95: t[Math.floor(t.length * 0.95)] } : null
    })(),
  }
})
console.log(`${mobile ? 'celular (CPU 4× mais lenta)' : dpr2 ? 'MacBook 1440×900 @2' : 'desktop 1920×1080'}: ${r.n} quadros`)
console.log(`  fps médio ${r.fps.toFixed(1)} · intervalo p50 ${r.p50.toFixed(1)} ms · p95 ${r.p95.toFixed(1)} ms · p99 ${r.p99.toFixed(1)} ms`)
console.log(`  GPU: ${r.gpu}`)
if (r.render) console.log(`  canvas.render (quadros que desenharam): ${r.render.n} · p50 ${r.render.p50.toFixed(1)} ms · p95 ${r.render.p95.toFixed(1)} ms`)
console.log(`  quadros > 20 ms: ${r.over20} (${((r.over20 / r.n) * 100).toFixed(1)}%) · > 33 ms: ${r.over33} · tarefas longas: ${r.long}`)
await browser.close()
await new Promise((res) => server.httpServer.close(res))
