// Tráfego por visita: quantos MB cada tipo de visita baixa (build de produção, cache vazio).
//   a) abre e sai em 10 s (conta desde a navegação, sem rolar)
//   b) rola até a metade da pista em ~30 s, num ritmo de leitura
//   c) rola até o fim em ~60 s
//   d) rola o filme inteiro em ~12 s (rápido: mede os buracos, quadros sem imagem, e a prévia)
//   e) rola até Pavimentos, abre "Escolha seu andar", a planta em 3D e três ambientes com os filmes
//      (--only=e; não entra na lista padrão)
// Conta os bytes que chegaram, inclusive de pedidos ainda em andamento quando a visita termina.
// Uso: npm run build && node scripts/traffic.mjs [--mobile] [--only=a,b,c,d] [--port=4324]
import { preview } from 'vite'
import { chromium } from 'playwright'

const mobile = process.argv.includes('--mobile')
const only = (process.argv.find((a) => a.startsWith('--only=')) ?? '--only=a,b,c,d').slice(7).split(',')
const port = Number((process.argv.find((a) => a.startsWith('--port=')) ?? '--port=4324').slice(7))
// desktop numa fibra comum; celular num 4G bom (o pior caso para a cota é a rede rápida)
const NET = mobile ? { mbps: 30, latency: 40 } : { mbps: 100, latency: 20 }
const server = await preview({ preview: { port, strictPort: true }, logLevel: 'warn' })
const browser = await chromium.launch({ args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'] }) // o cenário e usa a planta em 3D
const BUDGET_GB = 100

const kind = (u) => {
  const m = u.match(/\/(frames(?:-[a-z]+)?|stills)\//)
  if (m) return m[1]
  if (u.includes('/fonts/')) return 'fontes'
  // Etapa 2 (tudo sob demanda)
  if (u.includes('/ambientes/v/')) return 'e2 filmes'
  if (u.includes('/ambientes/')) return 'e2 fotos'
  if (u.includes('/plantas/')) return 'e2 planta'
  if (u.includes('/vistas/')) return 'e2 vistas'
  if (/\/assets\/scene-/.test(u)) return 'e2 3d'
  if (/\/assets\/explore-/.test(u)) return 'e2 código'
  return 'app'
}

async function visit(scenario) {
  const ctx = await browser.newContext(
    mobile
      ? { viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true }
      : { viewport: { width: 1920, height: 1080 } },
  )
  const page = await ctx.newPage()
  const cdp = await ctx.newCDPSession(page)
  await cdp.send('Network.enable')
  // o cenário e roda sem limite de rede: com a rede emulada, o navegador de teste cai ao tocar vídeo.
  // O total não muda para menos: sem limite, cada filme baixa inteiro.
  if (scenario !== 'e') await cdp.send('Network.emulateNetworkConditions', {
    offline: false,
    latency: NET.latency,
    downloadThroughput: (NET.mbps * 1e6) / 8,
    uploadThroughput: (10 * 1e6) / 8,
  })
  const reqs = new Map()
  cdp.on('Network.requestWillBeSent', (e) => reqs.set(e.requestId, { url: e.request.url, got: 0, fin: 0 }))
  cdp.on('Network.dataReceived', (e) => {
    const r = reqs.get(e.requestId)
    if (r) r.got += e.encodedDataLength
  })
  cdp.on('Network.loadingFinished', (e) => {
    const r = reqs.get(e.requestId)
    if (r) r.fin = e.encodedDataLength
  })
  const t0 = Date.now()
  await page.goto(`http://localhost:${port}/?perf${scenario === 'e' ? '&gl=1' : ''}`, { waitUntil: 'commit' })
  // o .hud vem depois do .preloader no HTML: se ele existe e o preloader não, a cortina já abriu
  await page.waitForFunction(() => window.__film && document.querySelector('.hud') && !document.querySelector('.preloader'), null, {
    timeout: 120000,
    polling: 100,
  })
  const preloader = (Date.now() - t0) / 1000
  await page.evaluate(() => (window.__film.previewLog.length = 0))

  const track = await page.evaluate(() => document.querySelector('.track').offsetHeight - innerHeight)
  const scroll = async (to, seconds) => {
    const steps = Math.round(seconds * 20)
    for (let i = 0; i < steps; i++) {
      if (mobile) await page.evaluate((d) => window.scrollBy(0, d), (to * track) / steps)
      else await page.mouse.wheel(0, (to * track) / steps / 0.9)
      await page.waitForTimeout(50)
    }
  }
  if (scenario === 'a') await page.waitForTimeout(Math.max(0, 10000 - (Date.now() - t0)))
  if (scenario === 'b') await scroll(0.5, 30), await page.waitForTimeout(2000)
  if (scenario === 'c') await scroll(1, 60), await page.waitForTimeout(2000)
  if (scenario === 'd') await scroll(1, 12), await page.waitForTimeout(1500)
  if (scenario === 'e') {
    // rola até Pavimentos (~18 s), abre "Escolha seu andar", a planta em 3D e três ambientes:
    // sala, terraço e cozinha, com os três percursos filmados (o caso mais pesado)
    const to = await page.evaluate(() => window.__lenis ? (292 / window.__tl.duration()) : 0.25)
    await scroll(to, 18)
    await page.waitForTimeout(1500)
    const act = (sel) => page.evaluate((q) => document.querySelector(q).click(), sel)
    await act('[data-explore]')
    await page.waitForSelector('.ex')
    await page.waitForTimeout(2500)
    await act('.ex__go')
    await page.waitForSelector('.pl[data-ready]', { timeout: 60000 })
    await page.waitForTimeout(4000)
    await act('.pl [data-amb="sala"]')
    const at = (k) => page.waitForFunction((x) => window.__rooms && window.__rooms.cur === x && !window.__rooms.busy, k, { timeout: 60000 })
    await at('sala')
    for (const k of ['terraco', 'sala', 'cozinha']) {
      await page.waitForTimeout(2500)
      await act(`.rm [data-amb="${k}"]`)
      await at(k)
    }
    await page.waitForTimeout(2500)
  }
  const film = await page.evaluate(() => {
    const f = window.__film
    return { blank: f.blankFrames, preview: f.previewLog.length, y: scrollY }
  })
  const agg = {}
  let total = 0
  for (const r of reqs.values()) {
    const b = Math.max(r.got, r.fin)
    const k = kind(r.url)
    agg[k] = (agg[k] ?? 0) + b
    total += b
  }
  await ctx.close()
  return { total, agg, preloader, ...film }
}

const MB = (b) => (b / 1e6).toFixed(1)
const label = { a: 'a) sai em 10 s', b: 'b) até a metade', c: 'c) até o fim', d: 'd) fim, rápido (12 s)', e: 'e) planta + 3 ambientes' }
console.log(`${mobile ? 'celular 390×844 @3 · 4G 30 Mbps, 40 ms' : 'desktop 1920×1080 · 100 Mbps, 20 ms'} · cache vazio`)
for (const s of only) {
  const r = await visit(s)
  const parts = Object.entries(r.agg)
    .filter(([, b]) => b > 50e3)
    .sort((x, y) => y[1] - x[1])
    .map(([k, b]) => `${k} ${MB(b)}`)
    .join(' · ')
  const fit = Math.floor((BUDGET_GB * 1e9) / r.total)
  console.log(`  ${label[s].padEnd(22)} ${MB(r.total).padStart(6)} MB → ${fit.toLocaleString('pt-BR')} visitas em ${BUDGET_GB} GB`)
  console.log(`      ${parts}`)
  if (s !== 'a') console.log(`      quadros sem imagem: ${r.blank} · desenhados com a prévia: ${r.preview}`)
}
await browser.close()
await new Promise((res) => server.httpServer.close(res))
