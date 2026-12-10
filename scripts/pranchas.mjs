// Pranchas de revisão: uma por capítulo e por perfil, com os momentos-chave lado a lado.
//   out/prancha_<capítulo>_desktop.jpg (1440 × 900) e out/prancha_<capítulo>_mobile.jpg (390 × 844 @2)
// Modo gravação (posição determinística), com todos os quadros carregados.
// Uso: node scripts/pranchas.mjs [--only=desktop|mobile] [--ch=3,4,5,6]
import { createServer } from 'vite'
import { chromium } from 'playwright'
import { mkdirSync, rmSync } from 'node:fs'
import { execFileSync } from 'node:child_process'

const only = (process.argv.find((a) => a.startsWith('--only=')) ?? '').slice(7)
const chapters = (process.argv.find((a) => a.startsWith('--ch=')) ?? '').slice(5).split(',').filter(Boolean)
// vh de cada momento (timeline em src/timeline.ts)
const CHAPTERS = {
  '1-maquete': [0, 40, 70, 90],
  '2-obra': [110, 130, 150, 200, 236],
  // T2 de 390 a 420: os quadros do meio da abertura
  '3-pavimentos': [262, 292, 326, 370, 394, 400, 404, 408, 412, 418],
  // montante de 546 a 560
  '4-cobertura': [440, 470, 520, 547, 550, 553, 556, 559],
  '5-sala': [590, 628, 640, 652, 664, 690],
  // T3 de 760 a 790
  '6-lazer': [740, 764, 770, 774, 778, 782, 788, 830, 872],
  '7-rooftop': [910, 950, 980, 1004],
}
const PROFILES = [
  { key: 'desktop', viewport: { width: 1440, height: 900 }, dpr: 1, mobile: false, w: 480, cols: 4 },
  { key: 'mobile', viewport: { width: 390, height: 844 }, dpr: 2, mobile: true, w: 260, cols: 8 },
].filter((p) => !only || p.key === only)

mkdirSync('out/shots', { recursive: true })
const server = await createServer({ server: { port: 5193, strictPort: true }, logLevel: 'warn' })
await server.listen()
const browser = await chromium.launch()
for (const p of PROFILES) {
  const page = await browser.newPage({ viewport: p.viewport, deviceScaleFactor: p.dpr, isMobile: p.mobile, hasTouch: p.mobile })
  page.on('pageerror', (e) => console.error('pageerror', e.message))
  await page.goto('http://localhost:5193/?rec=1&drive=1')
  await page.waitForFunction(() => window.__rec && window.__film)
  await page.evaluate(() => window.__rec.ready)
  for (const [name, vhs] of Object.entries(CHAPTERS)) {
    if (chapters.length && !chapters.some((c) => name.startsWith(c))) continue
    const files = []
    for (const v of vhs) {
      await page.evaluate((x) => window.__rec.seekVh(x), v)
      await page.waitForTimeout(120)
      const f = `out/shots/p_${p.key}_${name}_${v}.png`
      await page.screenshot({ path: f })
      files.push(f)
    }
    const cols = Math.min(p.cols, files.length)
    const rows = Math.ceil(files.length / cols)
    const filler = rows * cols - files.length
    const inputs = files.flatMap((f) => ['-i', f])
    // ffmpeg xstack com grade fixa; as células vazias ficam em branco
    const scaled = files.map((_, i) => `[${i}]scale=${p.w}:-2[s${i}]`).join(';')
    const pad = filler ? `;color=c=white:s=${p.w}x${Math.round((p.w * p.viewport.height) / p.viewport.width / 2) * 2}:d=1[f0]` : ''
    const cells = files.map((_, i) => `[s${i}]`).join('') + (filler ? '[f0]'.repeat(1) : '')
    const n = files.length + (filler ? 1 : 0)
    const layout = Array.from({ length: n }, (_, i) => `${i % cols ? Array.from({ length: i % cols }, () => 'w0').join('+') : 0}_${Math.floor(i / cols) ? Array.from({ length: Math.floor(i / cols) }, () => 'h0').join('+') : 0}`).join('|')
    const out = `out/prancha_${name}_${p.key}.jpg`
    execFileSync('ffmpeg', ['-v', 'error', '-y', ...inputs, '-filter_complex', `${scaled}${pad};${cells}xstack=inputs=${n}:layout=${layout}:fill=white`, '-frames:v', '1', '-q:v', '3', out])
    if (!process.argv.includes("--keep")) files.forEach((f) => rmSync(f))
    console.log(out)
  }
  await page.close()
}
await browser.close()
await server.close()
