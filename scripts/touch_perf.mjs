// Fluidez no celular com gestos de toque reais (Input.dispatchTouchEvent do CDP).
// Celular emulado: 390×844 DPR 3, CPU 4× mais lenta, GPU ligada, rede 4G emulada, cache vazio.
// Logo depois da cortina abrir:
//   - passadas RÁPIDAS (flick de 420 px em 120 ms ≈ 3500 px/s, solta com o dedo em movimento → inércia)
//     e LENTAS (260 px em 520 ms ≈ 500 px/s);
//   - mede o intervalo entre quadros (fps e p95), quantos capítulos cada passada atravessa (depois
//     de assentar) e quantos quadros o canvas desenhou com a prévia de 400 px.
// Uso: npm run build && node scripts/touch_perf.mjs [--runs=2] [--json=out/x.json]
import { preview } from 'vite'
import { chromium } from 'playwright'
import { writeFileSync } from 'node:fs'

const runs = Number((process.argv.find((a) => a.startsWith('--runs=')) ?? '--runs=2').slice(7))
const NET = { mbps: 9, latency: 60 } // ≈ "Fast 4G" do DevTools
const server = await preview({ preview: { port: 4324, strictPort: true }, logLevel: 'warn' })
const browser = await chromium.launch({ channel: 'chromium', args: ['--ignore-gpu-blocklist', '--enable-gpu', '--use-angle=d3d11'] })

const SCENES = ['Maquete', 'Obra', 'Pavimentos', 'Cobertura', 'Sala', 'Lazer', 'Rooftop']
const all = []
for (let run = 0; run < runs; run++) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true })
  const page = await ctx.newPage()
  page.on('pageerror', (e) => console.error('pageerror', e.message))
  const cdp = await ctx.newCDPSession(page)
  await cdp.send('Network.enable')
  await cdp.send('Network.emulateNetworkConditions', {
    offline: false,
    latency: NET.latency,
    downloadThroughput: (NET.mbps * 1e6) / 8,
    uploadThroughput: (1.5 * 1e6) / 8,
  })
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 })
  await page.goto('http://localhost:4324/?perf', { waitUntil: 'commit' })
  await page.waitForFunction(() => document.documentElement.dataset.revealed === '1', null, { timeout: 180000, polling: 50 })
  const t0 = await page.evaluate(() => performance.now())
  await page.waitForFunction(() => !document.querySelector('.preloader'), null, { timeout: 30000 })
  await page.waitForTimeout(600)

  await page.evaluate(() => {
    window.__perf = { deltas: [], last: 0, on: true }
    const loop = (t) => {
      const p = window.__perf
      if (p.last) p.deltas.push(t - p.last)
      p.last = t
      if (p.on) requestAnimationFrame(loop)
    }
    requestAnimationFrame(loop)
  })
  const state = () =>
    page.evaluate(() => {
      const v = window.__tl.time()
      const S = [0, 90, 240, 420, 560, 700, 900]
      let i = 0
      while (i < 6 && v >= S[i + 1]) i++
      return { v, i }
    })
  // espera o filme assentar (timeline parada por ~300 ms)
  const settle = async () => {
    let prev = -1
    for (let k = 0; k < 40; k++) {
      await page.waitForTimeout(150)
      const { v } = await state()
      if (Math.abs(v - prev) < 0.05) break
      prev = v
    }
    return state()
  }
  // Toque de verdade no pipeline de entrada (touchStart → touchMove a cada 16 ms → touchEnd): o
  // navegador gera rolagem e inércia nativas, e o Lenis (syncTouch) recebe os mesmos eventos.
  // (Input.synthesizeScrollGesture com gestureSourceType 'touch' não produz eventos de toque neste
  // Chromium, nem com janela; por isso o gesto é montado à mão.)
  // Disparados no ritmo do gesto, sem esperar a confirmação de cada um (com a CPU 4× mais lenta
  // a confirmação atrasa e a passada viraria um arraste lento), e com o horário do evento explícito.
  const swipe = async (dist, ms) => {
    const x = 195
    const y0 = dist > 300 ? 660 : 560
    const n = Math.max(3, Math.round(ms / 16))
    const t0 = Date.now() / 1000
    const sent = [cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y: y0 }], timestamp: t0 })]
    for (let k = 1; k <= n; k++) {
      await new Promise((r) => setTimeout(r, ms / n))
      sent.push(cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: y0 - (dist * k) / n }], timestamp: t0 + (ms * k) / n / 1000 }))
    }
    sent.push(cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [], timestamp: t0 + (ms + 8) / 1000 }))
    await Promise.all(sent)
  }

  const out = { fast: [], slow: [], burst: null }
  // 1) Rajada logo depois da cortina (rede ainda baixando): passadas rápidas uma atrás da outra,
  //    a cada 320 ms, até o fim do filme. É aqui que a prévia de 400 px poderia aparecer.
  const tb = Date.now()
  let flicks = 0
  while ((await state()).v < 990 && flicks < 90) {
    await swipe(420, 120)
    await page.waitForTimeout(200)
    flicks++
  }
  out.burst = { flicks, seconds: (Date.now() - tb) / 1000 }
  await page.waitForTimeout(800)
  const burstDeltas = await page.evaluate(() => {
    const d = window.__perf.deltas
    window.__perf.deltas = []
    return d
  })
  // volta ao topo
  await page.evaluate(() => (window.__lenis ? window.__lenis.scrollTo(0, { immediate: true, force: true }) : window.scrollTo(0, 0)))
  await page.waitForTimeout(1500)
  await page.evaluate(() => (window.__perf.deltas = []))
  // 2) Passadas rápidas isoladas (cada uma espera assentar): quantos capítulos atravessa
  for (let k = 0; k < 10; k++) {
    const a = await state()
    if (a.v > 960) break
    await swipe(420, 120)
    const b = await settle()
    out.fast.push({ from: a.v, to: b.v, scenes: b.i - a.i, fromName: SCENES[a.i], toName: SCENES[b.i] })
  }
  const fastDeltas = await page.evaluate(() => {
    const d = window.__perf.deltas
    window.__perf.deltas = []
    return d
  })
  // 3) Passadas lentas (de volta do meio do filme)
  await page.evaluate(() => (window.__lenis ? window.__lenis.scrollTo(0, { immediate: true, force: true }) : window.scrollTo(0, 0)))
  await page.waitForTimeout(1200)
  await page.evaluate(() => (window.__perf.deltas = []))
  for (let k = 0; k < 8; k++) {
    const a = await state()
    await swipe(260, 520)
    const b = await settle()
    out.slow.push({ from: a.v, to: b.v, scenes: b.i - a.i })
  }
  const r = await page.evaluate((t0) => {
    window.__perf.on = false
    return { slowDeltas: window.__perf.deltas, previews: window.__film.previewLog.map(([t, f]) => [t - t0, f]) }
  }, t0)
  all.push({ ...out, burstDeltas, fastDeltas, slowDeltas: r.slowDeltas, previews: r.previews })
  await ctx.close()
}
await browser.close()
await new Promise((res) => server.httpServer.close(res))

const stats = (d) => {
  d = d.slice(3).sort((a, b) => a - b)
  const q = (x) => d[Math.min(d.length - 1, Math.floor(x * d.length))]
  return { n: d.length, fps: 1000 / (d.reduce((a, b) => a + b, 0) / d.length), p95: q(0.95), p50: q(0.5), over33: d.filter((v) => v > 33.4).length }
}
const f = stats(all.flatMap((x) => x.fastDeltas))
const bu = stats(all.flatMap((x) => x.burstDeltas))
const s = stats(all.flatMap((x) => x.slowDeltas))
const fast = all.flatMap((x) => x.fast)
const slow = all.flatMap((x) => x.slow)
const pv = all.flatMap((x) => x.previews)
const avg = (a) => a.reduce((x, y) => x + y, 0) / (a.length || 1)
console.log(`celular 390×844 @3 · CPU 4× · GPU · ${NET.mbps} Mbps/${NET.latency} ms · ${runs} execução(ões)`)
console.log(`  rajada (${all.map((x) => `${x.burst.flicks} passadas em ${x.burst.seconds.toFixed(0)} s`).join(', ')}): fps ${bu.fps.toFixed(1)} · p50 ${bu.p50.toFixed(1)} ms · p95 ${bu.p95.toFixed(1)} ms · >33 ms: ${bu.over33}/${bu.n}`)
console.log(`  passadas rápidas: fps ${f.fps.toFixed(1)} · p50 ${f.p50.toFixed(1)} ms · p95 ${f.p95.toFixed(1)} ms · >33 ms: ${f.over33}/${f.n}`)
console.log(`  passadas lentas:  fps ${s.fps.toFixed(1)} · p50 ${s.p50.toFixed(1)} ms · p95 ${s.p95.toFixed(1)} ms · >33 ms: ${s.over33}/${s.n}`)
console.log(`  rápida: avança ${avg(fast.map((x) => x.to - x.from)).toFixed(0)} vh de timeline em média · capítulos atravessados: ${fast.map((x) => x.scenes).join(' ')} (máx ${Math.max(...fast.map((x) => x.scenes))})`)
console.log(`  lenta:  avança ${avg(slow.map((x) => x.to - x.from)).toFixed(0)} vh de timeline em média`)
console.log(`  quadros desenhados com prévia (rajada logo após a cortina): ${pv.length} no total · ${pv.filter(([t]) => t > 3000).length} depois de 3 s · ${pv.filter(([t]) => t > 6000).length} depois de 6 s · por execução: ${all.map((x) => x.previews.length).join(', ')}`)
console.log(`  pousos (vh) após cada rápida: ${fast.map((x) => x.to.toFixed(0)).join(' ')}`)
const json = (process.argv.find((a) => a.startsWith('--json=')) ?? '').slice(7)
if (json) writeFileSync(json, JSON.stringify(all, null, 1))
