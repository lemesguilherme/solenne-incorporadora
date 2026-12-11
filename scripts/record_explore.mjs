// Grava o "mergulho" da Etapa 2 para o README: fachada → andar → a faixa se abre → planta em 3D →
// ambiente. Uso: npm run build && node scripts/record_explore.mjs   → docs/mergulho.gif (+ out/explore/mergulho.webm)
import { preview } from 'vite'
import { chromium } from 'playwright'
import { mkdirSync, readdirSync, renameSync, rmSync } from 'node:fs'
import { execFileSync } from 'node:child_process'

const W = 1280
const H = 720
rmSync('out/explore/rec', { recursive: true, force: true }) // só a gravação desta rodada fica na pasta
mkdirSync('out/explore/rec', { recursive: true })
const server = await preview({ preview: { port: 4327, strictPort: true }, logLevel: 'warn' })
const browser = await chromium.launch({ args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'] })
const ctx = await browser.newContext({ viewport: { width: W, height: H }, recordVideo: { dir: 'out/explore/rec', size: { width: W, height: H } } })
const page = await ctx.newPage()
const t0 = Date.now()
await page.goto('http://localhost:4327/?perf&gl=1')
await page.waitForFunction(() => !document.querySelector('.preloader'), null, { timeout: 60000 })
await page.locator('.elevator [data-floor="pavimentos"]').click()
await page.waitForTimeout(4500)
// aquece o que o mergulho usa, para a gravação não esperar a rede
await page.locator('[data-explore]').hover()
await page.waitForTimeout(600)
const start = (Date.now() - t0) / 1000
await page.locator('[data-explore]').click()
await page.waitForSelector('.ex')
await page.waitForTimeout(1500)
const band = (n) => page.evaluate((k) => window.__ex.bandBox(k), n)
for (const n of [13, 15, 17]) {
  const b = await band(n)
  await page.mouse.move(b.x + b.w * 0.55, b.y + b.h / 2, { steps: 12 })
  await page.waitForTimeout(450)
}
const go = await page.locator('.ex__go').boundingBox()
await page.mouse.move(go.x + go.width / 2, go.y + go.height / 2, { steps: 20 })
await page.waitForTimeout(300)
await page.mouse.down()
await page.mouse.up()
await page.waitForSelector('.pl[data-ready]', { timeout: 30000 })
await page.waitForTimeout(2300)
await page.mouse.move(700, 380, { steps: 10 })
await page.mouse.down()
await page.mouse.move(470, 350, { steps: 45 })
await page.mouse.up()
await page.waitForTimeout(900)
await page.locator('#pl-hour').focus()
for (let k = 0; k < 10; k++) {
  await page.keyboard.press('ArrowRight')
  await page.waitForTimeout(110)
}
await page.waitForTimeout(1300)
await page.locator('.pspot').filter({ hasText: 'Sala' }).click()
await page.waitForFunction(() => window.__rooms && window.__rooms.cur === 'sala' && !window.__rooms.busy)
await page.waitForTimeout(1500)
await page.locator('.rm [role="tab"][data-amb="terraco"]').click()
await page.waitForFunction(() => window.__rooms.cur === 'terraco' && !window.__rooms.busy, null, { timeout: 30000 })
await page.waitForTimeout(1200)
const end = (Date.now() - t0) / 1000
await ctx.close()
await browser.close()
await new Promise((r) => server.httpServer.close(r))
const file = readdirSync('out/explore/rec').find((f) => f.endsWith('.webm'))
rmSync('out/explore/mergulho.webm', { force: true })
renameSync(`out/explore/rec/${file}`, 'out/explore/mergulho.webm')
const vf = 'setpts=PTS/1.5,fps=10,scale=600:-1:flags=lanczos' // 1,5× mais rápido: o GIF fica em ~14 s
execFileSync('ffmpeg', ['-v', 'error', '-y', '-ss', String(start), '-t', String(end - start), '-i', 'out/explore/mergulho.webm', '-vf', `${vf},palettegen=max_colors=128:stats_mode=diff`, 'out/explore/pal.png'])
execFileSync('ffmpeg', ['-v', 'error', '-y', '-ss', String(start), '-t', String(end - start), '-i', 'out/explore/mergulho.webm', '-i', 'out/explore/pal.png', '-lavfi', `${vf}[x];[x][1:v]paletteuse=dither=bayer:bayer_scale=5:diff_mode=rectangle`, 'docs/mergulho.gif'])
console.log(`docs/mergulho.gif (${(end - start).toFixed(1)} s)`)
