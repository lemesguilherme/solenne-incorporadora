// WebP de reserva: simula um navegador sem AVIF (toda imagem AVIF falha ao decodificar, como num
// Safari antigo) e confere que o site pede só .webp, não mostra erro e desenha os quadros completos.
// Para comparar, roda também o navegador normal (com AVIF), que deve pedir .avif nas séries que
// src/avif.json liga. Usa a versão de produção: rode npm run build antes.
// Uso: node scripts/check_fallback.mjs [--mobile]
import { preview } from 'vite'
import { chromium } from 'playwright'

const mobile = process.argv.includes('--mobile')
const server = await preview({ preview: { port: 4331, strictPort: true }, logLevel: 'warn' })
const browser = await chromium.launch()
// sem AVIF: o src de qualquer imagem AVIF (data URI ou .avif) vira um endereço que não decodifica
const NO_AVIF = () => {
  const d = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'src')
  Object.defineProperty(HTMLImageElement.prototype, 'src', {
    ...d,
    set(v) {
      d.set.call(this, /^data:image\/avif|\.avif(\?|$)/.test(String(v)) ? 'data:image/avif;base64,AAAA' : v)
    },
  })
}
let fails = 0
for (const avif of [false, true]) {
  const ctx = await browser.newContext(
    mobile ? { viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true } : { viewport: { width: 1920, height: 1080 } },
  )
  if (!avif) await ctx.addInitScript(NO_AVIF)
  const page = await ctx.newPage()
  const errors = []
  const kinds = { webp: 0, avif: 0 }
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
  page.on('requestfinished', (r) => {
    const m = r.url().match(/\/frames[^/]*\/\d+\.(webp|avif)(\?|$)/)
    if (m) kinds[m[1]]++
  })
  await page.goto('http://localhost:4331/?perf')
  await page.waitForFunction(() => window.__film && document.querySelector('.hud') && !document.querySelector('.preloader'), null, { timeout: 60000 })
  const track = await page.evaluate(() => document.querySelector('.track').offsetHeight - innerHeight)
  for (let i = 0; i < 120; i++) {
    if (mobile) await page.evaluate((d) => window.scrollBy(0, d), (0.6 * track) / 120)
    else await page.mouse.wheel(0, (0.6 * track) / 120 / 0.9)
    await page.waitForTimeout(50)
  }
  await page.waitForTimeout(2000)
  const f = await page.evaluate(() => {
    const f = window.__film
    return { full: f.tier.filter((t) => t === 3).length, blank: f.blankFrames, file: f.drawn.file, w: f.imgs[f.drawn.a]?.naturalWidth }
  })
  const label = avif ? 'com AVIF' : 'sem AVIF (simulado)'
  console.log(`${mobile ? 'celular' : 'desktop'} ${label}: quadros .webp ${kinds.webp} · .avif ${kinds.avif} · completos na memória ${f.full} · sem imagem ${f.blank} · na tela ${f.file} (${f.w} px) · erros ${errors.length}`)
  const bad = errors.length > 0 || f.blank > 0 || f.full === 0 || (!avif && kinds.avif > 0)
  if (bad) {
    fails++
    if (errors.length) console.log('   ' + errors.slice(0, 5).join('\n   '))
  }
  await ctx.close()
}
console.log(fails ? 'FALHOU' : 'ok')
await browser.close()
await new Promise((r) => server.httpServer.close(r))
process.exitCode = fails ? 1 : 0
