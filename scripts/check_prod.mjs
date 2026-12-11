// Teste da URL publicada: carrega em modo normal, rola o filme inteiro e reporta erros de console,
// respostas 4xx/5xx, quadros carregados (por pasta) e o cache dos arquivos estáticos.
// FALHA (código de saída 1) se houver erro de console, resposta 4xx/5xx, qualquer arquivo de
// /frames*/, /stills/, /assets/, /img/ ou /fonts/ sem "immutable" no Cache-Control, ou se a página
// parada depois do preloader baixar mais que o começo do filme (a carga é por janela do scroll).
// Os fantasmas na produção: node scripts/check_ghosts.mjs --url=<url>
// Uso: node scripts/check_prod.mjs <url> [--mobile | --dpr2]
import { chromium } from 'playwright'
import { mkdirSync } from 'node:fs'

const url = process.argv[2]
const mobile = process.argv.includes('--mobile')
const dpr2 = process.argv.includes('--dpr2') // MacBook 1440 × 900 @2 (série de 2560)
mkdirSync('out/shots', { recursive: true })
const browser = await chromium.launch()
const page = await browser.newPage(
  mobile
    ? { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true }
    : dpr2
      ? { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 }
      : { viewport: { width: 1920, height: 1080 } },
)
const errors = []
const bad = []
const frames = {} // pasta → quantidade (frames, frames-l, frames-m, frames-mp, frames-p)
const statics = { ok: 0, bad: [] } // /frames*/, /stills/, /assets/, /img/, /fonts/ e o Cache-Control de cada um
page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
page.on('pageerror', (e) => errors.push(e.message))
page.on('response', (r) => {
  if (r.status() >= 400) bad.push(`${r.status()} ${r.url()}`)
  const path = new URL(r.url()).pathname
  const dir = path.match(/^\/(frames[^/]*)\//)?.[1]
  if (dir) frames[dir] = (frames[dir] ?? 0) + 1
  if (r.status() < 400 && (dir || /^\/(img|fonts|stills|assets)\//.test(path))) {
    const cc = r.headers()['cache-control'] ?? '(sem)'
    if (/immutable/.test(cc) && /max-age=31536000/.test(cc)) statics.ok++
    else statics.bad.push(`${cc}  ${path}`)
  }
})
const t0 = Date.now()
await page.goto(url, { waitUntil: 'domcontentloaded' })
await page.waitForFunction(() => !document.body.classList.contains('is-loading'), null, { timeout: 90000 })
const ready = ((Date.now() - t0) / 1000).toFixed(1)
const tag = mobile ? 'prod_m' : dpr2 ? 'prod_2x' : 'prod'
const count = () => Object.entries(frames).filter(([k]) => k !== 'frames-p').reduce((a, [, v]) => a + v, 0)
const atReady = count()
await page.waitForTimeout(3000)
const idle = count() // parada 3 s depois do preloader: só o "pronto" (20 primeiros quadros), nada da janela
const IDLE_MAX = 30
await page.screenshot({ path: `out/shots/${tag}_hero.png` })
const h = await page.evaluate(() => document.documentElement.scrollHeight)
for (let y = 0; y < h; y += 300) {
  await page.evaluate((v) => window.scrollTo(0, v), y)
  await page.waitForTimeout(40)
}
await page.waitForTimeout(1500)
await page.evaluate(() => window.scrollTo(0, document.querySelector('.track').offsetHeight * 0.55))
await page.waitForTimeout(2500)
await page.screenshot({ path: `out/shots/${tag}_meio.png` })
const nFrames = Object.values(frames).reduce((a, b) => a + b, 0)
console.log(`${mobile ? 'celular' : dpr2 ? 'MacBook @2' : 'desktop'}: preloader liberou em ${ready}s · quadros baixados: ${nFrames} (${Object.entries(frames).map(([k, v]) => `${k} ${v}`).join(' · ')})`)
console.log(`  janela: ${atReady} quadros ao liberar, ${idle} depois de 3 s parada (máx. ${IDLE_MAX}), ${nFrames} depois de rolar`)
console.log(`  cache immutable de 1 ano: ${statics.ok} ok, ${statics.bad.length} sem${statics.bad.length ? '\n   ' + statics.bad.slice(0, 8).join('\n   ') : ''}`)
console.log(`  respostas 4xx/5xx: ${bad.length}${bad.length ? '\n   ' + bad.slice(0, 8).join('\n   ') : ''}`)
console.log(`  erros de console: ${errors.length}${errors.length ? '\n   ' + errors.slice(0, 8).join('\n   ') : ''}`)
await browser.close()
const fail = statics.bad.length > 0 || bad.length > 0 || errors.length > 0 || nFrames === 0 || idle > IDLE_MAX
console.log(fail ? 'FALHOU' : 'ok')
process.exitCode = fail ? 1 : 0
