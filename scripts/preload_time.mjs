// Tempo do preloader na primeira visita com rede emulada (padrão: 10 Mbps, 40 ms, cache vazio).
// Depois rola rápido pelo filme e conta "buracos": quadros em que o canvas não tinha nenhuma imagem
// para desenhar. Usa o build de produção.
// Uso: npm run build && node scripts/preload_time.mjs [--mobile | --dpr2] [--mbps=10] [--latency=40] [--runs=3] [--net]
import { preview } from 'vite'
import { chromium } from 'playwright'

const mobile = process.argv.includes('--mobile')
const dpr2 = process.argv.includes('--dpr2') // MacBook 1440 × 900 @2 (série de 2560)
const mbps = Number((process.argv.find((a) => a.startsWith('--mbps=')) ?? '--mbps=10').slice(7))
const runs = Number((process.argv.find((a) => a.startsWith('--runs=')) ?? '--runs=3').slice(7))
const latency = Number((process.argv.find((a) => a.startsWith('--latency=')) ?? '--latency=40').slice(10))
const server = await preview({ preview: { port: 4323, strictPort: true }, logLevel: 'warn' })
const browser = await chromium.launch()

const times = []
const opens = []
let holes = 0
let checked = 0
for (let r = 0; r < runs; r++) {
  const ctx = await browser.newContext(
    mobile
      ? { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true }
      : dpr2
        ? { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 }
        : { viewport: { width: 1920, height: 1080 } },
  )
  const page = await ctx.newPage()
  const cdp = await ctx.newCDPSession(page)
  await cdp.send('Network.enable')
  // contexto novo = cache vazio (setCacheDisabled também desligaria o reaproveitamento do <link rel=preload>)
  await cdp.send('Network.emulateNetworkConditions', {
    offline: false,
    latency,
    downloadThroughput: (mbps * 1e6) / 8,
    uploadThroughput: (5 * 1e6) / 8,
  })
  const reqs = new Map()
  cdp.on('Network.requestWillBeSent', (e) => reqs.set(e.requestId, { url: e.request.url, t0: e.timestamp }))
  cdp.on('Network.loadingFinished', (e) => {
    const r = reqs.get(e.requestId)
    if (r) Object.assign(r, { t1: e.timestamp, bytes: e.encodedDataLength })
  })
  const t0 = Date.now()
  await page.goto('http://localhost:4323/?perf', { waitUntil: 'commit' })
  const revealed = page
    .waitForFunction(() => document.documentElement.dataset.revealed === '1', null, { timeout: 120000, polling: 50 })
    .then(() => (Date.now() - t0) / 1000, () => NaN)
  // o .hud vem depois do .preloader no HTML: se ele existe e o preloader não, a cortina já abriu
  await page.waitForFunction(() => document.querySelector('.hud') && !document.querySelector('.preloader'), null, { timeout: 120000, polling: 50 })
  times.push((Date.now() - t0) / 1000)
  opens.push(await revealed)
  if (r === 0 && process.argv.includes('--net')) {
    const list = [...reqs.values()].filter((x) => x.t1)
    const start = Math.min(...list.map((x) => x.t0))
    const until = start + opens[0]
    const before = list.filter((x) => x.t1 <= until)
    const kind = (u) => (u.includes('/frames-p/') ? 'prévia' : /\/frames(-m)?\//.test(u) ? 'quadro' : u.includes('fonts.g') ? 'fonte' : 'app')
    const agg = {}
    for (const x of before) {
      const k = kind(x.url)
      agg[k] ??= { n: 0, kb: 0 }
      agg[k].n++
      agg[k].kb += x.bytes / 1024
    }
    console.log('  baixado até a cortina abrir:', Object.entries(agg).map(([k, v]) => `${k} ${v.n}× ${v.kb.toFixed(0)} KB`).join(' · '))
    const slow = before.sort((a, b) => b.t1 - b.t0 - (a.t1 - a.t0)).slice(0, 4)
    for (const x of slow) console.log(`   ${((x.t1 - x.t0) * 1000).toFixed(0)} ms  ${(x.bytes / 1024).toFixed(0)} KB  ${x.url.slice(-60)}`)
  }

  // logo em seguida: rolagem rápida pelo filme todo (~2 telas por segundo), contando quadros sem imagem
  if (r === 0) {
    const vh = mobile ? 844 : dpr2 ? 900 : 1080
    for (let y = 0; y <= vh * 10.2; y += vh / 6) {
      await page.evaluate((v) => window.scrollTo(0, v), y)
      await page.waitForTimeout(80)
      const blank = await page.evaluate(() => (window.__film ? window.__film.blankFrames : -1))
      checked++
      if (blank > 0) holes = blank
    }
  }
  await ctx.close()
}
const med = (a) => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)]
console.log(`${mobile ? 'celular' : dpr2 ? 'MacBook @2' : 'desktop'} · ${mbps} Mbps, ${latency} ms, cache vazio · ${runs} execuções`)
console.log(`  cortina começa a abrir: ${opens.map((t) => (isNaN(t) ? 'n/d' : t.toFixed(1) + 's')).join(', ')} (mediana ${isNaN(med(opens)) ? 'n/d' : med(opens).toFixed(1) + 's'})`)
console.log(`  preloader removido:     ${times.map((t) => t.toFixed(1) + 's').join(', ')} (mediana ${med(times).toFixed(1)}s)`)
console.log(`  rolagem rápida logo depois: ${checked} posições, quadros desenhados sem imagem: ${holes < 0 ? 'n/d' : holes}`)
await browser.close()
await new Promise((res) => server.httpServer.close(res))
