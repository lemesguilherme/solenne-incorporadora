// prefers-reduced-motion: reduce → página inteira (desktop e celular) em out/reduced_<perfil>.jpg.
// Também confere que o seletor e os hotspots funcionam sem animação.
// Uso: node scripts/shot_reduced.mjs
import { createServer } from 'vite'
import { chromium } from 'playwright'
import { execFileSync } from 'node:child_process'

const server = await createServer({ server: { port: 5195, strictPort: true }, logLevel: 'warn' })
await server.listen()
const browser = await chromium.launch()
let fails = 0
for (const p of [
  { key: 'desktop', viewport: { width: 1440, height: 900 }, dpr: 1, mobile: false },
  { key: 'mobile', viewport: { width: 390, height: 844 }, dpr: 2, mobile: true },
]) {
  const page = await browser.newPage({ viewport: p.viewport, deviceScaleFactor: p.dpr, isMobile: p.mobile, hasTouch: p.mobile, reducedMotion: 'reduce' })
  page.on('pageerror', (e) => (fails++, console.error('pageerror', e.message)))
  await page.goto('http://localhost:5195/')
  await page.waitForFunction(() => !document.querySelector('.preloader'))
  const h = await page.evaluate(() => document.body.scrollHeight)
  for (let y = 0; y < h; y += 400) {
    await page.evaluate((v) => window.scrollTo(0, v), y)
    await page.waitForTimeout(50)
  }
  await page.waitForTimeout(900)
  await page.locator('#tab-cobertura').click()
  const sel = await page.locator('[data-f="floor"]').textContent()
  console.log(`${p.key}: aba Cobertura → "${sel}" ${sel.startsWith('23') ? '✔' : '✖'}`)
  if (!sel.startsWith('23')) fails++
  // uma captura por seção (a captura de página inteira não pinta as imagens fora da tela)
  const files = []
  const n = await page.locator('.layer, .visita').count()
  for (let i = 0; i < n; i++) {
    await page.locator('.layer, .visita').nth(i).evaluate((el) => el.scrollIntoView())
    await page.waitForTimeout(500)
    const f = `out/shots/reduced_${p.key}_${i}.png`
    await page.screenshot({ path: f })
    files.push(f)
  }
  const w = p.mobile ? 260 : 480
  execFileSync('ffmpeg', ['-v', 'error', '-y', ...files.flatMap((f) => ['-i', f]), '-filter_complex', `${files.map((_, i) => `[${i}]scale=${w}:-1[s${i}]`).join(';')};${files.map((_, i) => `[s${i}]`).join('')}${p.mobile ? 'h' : 'v'}stack=inputs=${files.length}`, '-frames:v', '1', `out/reduced_${p.key}.jpg`])
  console.log(`out/reduced_${p.key}.jpg`)
  await page.close()
}
await browser.close()
await server.close()
process.exit(fails ? 1 : 0)
