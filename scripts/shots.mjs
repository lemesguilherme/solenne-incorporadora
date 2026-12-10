// Capturas de revisão em posições fixas do scroll (modo gravação), no desktop e no celular em pé.
// Uso: node scripts/shots.mjs [--vh=0,60,120] [--only=desktop|mobile]   → out/shots_<perfil>.jpg + PNGs
import { createServer } from 'vite'
import { chromium } from 'playwright'
import { mkdirSync } from 'node:fs'
import { execFileSync } from 'node:child_process'

const arg = (k, d) => (process.argv.find((a) => a.startsWith(`--${k}=`)) ?? `--${k}=${d}`).split('=')[1]
const VH = arg('vh', '0,40,80,100,115,130,150,190,236').split(',').map(Number)
const only = arg('only', '')
const PROFILES = [
  { key: 'desktop', viewport: { width: 1440, height: 900 }, dpr: 1, mobile: false },
  { key: 'mobile', viewport: { width: 390, height: 844 }, dpr: 2, mobile: true },
].filter((p) => !only || p.key === only)

mkdirSync('out/shots', { recursive: true })
const server = await createServer({ server: { port: 5197, strictPort: true }, logLevel: 'warn' })
await server.listen()
const browser = await chromium.launch()
for (const p of PROFILES) {
  const page = await browser.newPage({ viewport: p.viewport, deviceScaleFactor: p.dpr, isMobile: p.mobile, hasTouch: p.mobile })
  page.on('pageerror', (e) => console.error('pageerror', e.message))
  page.on('console', (m) => m.type() === 'error' && console.error('console', m.text()))
  await page.goto('http://localhost:5197/?rec=1&drive=1')
  await page.waitForFunction(() => window.__rec && window.__film)
  await page.evaluate(() => window.__rec.ready)
  const files = []
  for (const v of VH) {
    await page.evaluate((x) => window.__rec.seekVh(x), v)
    await page.waitForTimeout(120)
    const f = `out/shots/${p.key}_${String(v).padStart(4, '0')}.png`
    await page.screenshot({ path: f })
    files.push(f)
  }
  // prancha: todas as capturas lado a lado (ffmpeg)
  const w = p.mobile ? 260 : 480
  const cols = p.mobile ? Math.min(files.length, 9) : 3
  const inputs = files.flatMap((f) => ['-i', f])
  const scaled = files.map((_, i) => `[${i}]scale=${w}:-1[s${i}]`).join(';')
  const layout = files.map((_, i) => `${(i % cols) ? Array.from({ length: i % cols }, (_, k) => `w${k}`).join('+') : 0}_${Math.floor(i / cols) ? Array.from({ length: Math.floor(i / cols) }, (_, k) => `h${k}`).join('+') : 0}`).join('|')
  execFileSync('ffmpeg', ['-v', 'error', '-y', ...inputs, '-filter_complex', `${scaled};${files.map((_, i) => `[s${i}]`).join('')}xstack=inputs=${files.length}:layout=${layout}:fill=white`, '-frames:v', '1', `out/shots_${p.key}.jpg`])
  console.log(`out/shots_${p.key}.jpg`)
  await page.close()
}
await browser.close()
await server.close()
