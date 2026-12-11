// Capturas de revisão da Etapa 2 em seis telas (1920×1080, 1536×682, 1366×768, 1280×600, 390×844 e
// 360×740) e em todos os estados: fachada de dia e na hora azul, andar baixo, médio e topo, planta das
// três tipologias, ambientes durante e depois da passagem, e a vista do andar das três faixas.
// Uso: node scripts/shots_explore.mjs [--only=1536x682,390x844]
//   → out/explore/<tela>_<estado>.jpg e uma prancha por tela (out/explore/<tela>.jpg, com --sheet)
import { createServer } from 'vite'
import { chromium } from 'playwright'
import { mkdirSync } from 'node:fs'

const arg = (k, d) => (process.argv.find((a) => a.startsWith(`--${k}=`)) ?? `--${k}=${d}`).split('=')[1]
const only = arg('only', '').split(',').filter(Boolean)
const SIZES = [[1920, 1080], [1536, 682], [1366, 768], [1280, 600], [390, 844], [360, 740]]
const PROFILES = SIZES.map(([width, height]) => ({ key: `${width}x${height}`, viewport: { width, height }, mobile: width < 500 })).filter((p) => !only.length || only.includes(p.key))
const FLOORS = { baixo: 2, medio: 11, topo: 20 }

mkdirSync('out/explore', { recursive: true })
const server = await createServer({ server: { port: 5198, strictPort: true }, logLevel: 'warn' })
await server.listen()
const browser = await chromium.launch({ args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'] })
let fails = 0
for (const p of PROFILES) {
  const page = await browser.newPage({ viewport: p.viewport, deviceScaleFactor: p.mobile ? 2 : 1, isMobile: p.mobile, hasTouch: p.mobile })
  page.on('pageerror', (e) => (fails++, console.error('pageerror', e.message)))
  page.on('console', (m) => m.type() === 'error' && console.error('console', m.text()))
  const shot = async (name) => {
    await page.screenshot({ path: `out/explore/${p.key}_${name}.jpg`, type: 'jpeg', quality: 84 })
    // nada de texto para fora da tela: a etiqueta do andar e os avisos ficam inteiros
    const out = await page.evaluate(() =>
      [...document.querySelectorAll('.ex__tag, .pl__hint, .pano__label, .rm__cap, .ex__card, .pl__bar')]
        .filter((e) => e.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) && !e.closest('[inert]'))
        .map((e) => [e.className, e.getBoundingClientRect()])
        .filter(([, r]) => r.width && (r.left < -0.5 || r.top < -0.5 || r.right > innerWidth + 0.5 || r.bottom > innerHeight + 0.5))
        .map(([c]) => c),
    )
    if (out.length) fails++, console.error(`✖ ${p.key} ${name}: fora da tela → ${out.join(', ')}`)
  }
  const tap = (sel) => page.locator(sel).first().click()
  const esc = async () => (await page.keyboard.press('Escape'), await page.waitForTimeout(1100))
  await page.goto('http://localhost:5198/?rec=1&drive=1&perf=1&gl=1')
  await page.waitForFunction(() => window.__rec && window.__film)
  await page.evaluate(() => window.__rec.ready)
  await page.evaluate(() => window.__rec.seekVh(292))
  await tap('[data-explore]')
  await page.waitForSelector('.ex')
  await page.waitForTimeout(1500)
  for (const [name, n] of Object.entries(FLOORS)) {
    await page.evaluate((n) => window.__ex.select(n), n)
    await page.waitForTimeout(900)
    await shot(`1_fachada_${name}`)
  }
  await tap('.ex__views [data-view="noite"]')
  await page.waitForTimeout(4200)
  await shot('2_noite_topo')
  await page.evaluate(() => window.__ex.select(1))
  await page.waitForTimeout(900)
  await shot('2_noite_garden')
  await tap('.ex__views [data-view="entardecer"]')
  await page.waitForTimeout(3000)
  for (const [name, n] of Object.entries(FLOORS)) {
    await page.evaluate((n) => window.__ex.select(n), n)
    await tap('.ex__pano-btn')
    await page.waitForTimeout(2600)
    await shot(`3_vista_${name}`)
    await esc()
  }
  for (const [name, n] of [['garden', 1], ['tipo', 11], ['cobertura', 20]]) {
    await page.evaluate((n) => window.__ex.select(n), n)
    await page.waitForTimeout(700)
    await tap('.ex__go')
    await page.waitForSelector('.pl[data-ready]', { timeout: 25000 }).catch(() => (fails++, console.error(`✖ ${p.key}: planta ${name} não ficou pronta`)))
    await page.waitForTimeout(2400)
    await shot(`4_planta_${name}`)
    // a maquete inteira entre o título e a barra: nenhum ponto de ambiente fora da área livre
    const clip = await page.evaluate(() => {
      const bar = document.querySelector('.pl__bar').getBoundingClientRect()
      const head = document.querySelector('.pl__top > div').getBoundingClientRect()
      return [...document.querySelectorAll('.pspot')].map((s) => s.getBoundingClientRect()).filter((r) => r.width && (r.bottom > bar.top || r.top < head.bottom - 4)).length
    })
    if (clip) fails++, console.error(`✖ ${p.key} planta ${name}: ${clip} ponto(s) sob a barra ou o título`)
    if (name === 'cobertura') {
      await tap('.pl [data-amb="sala"]')
      await page.waitForTimeout(1800)
      await tap('.rm [role="tab"][data-amb="cozinha"]')
      await page.waitForTimeout(1300)
      await shot('5_ambientes_passagem')
      await page.waitForFunction(() => !window.__rooms.busy, null, { timeout: 25000 })
      await page.waitForTimeout(900)
      await shot('5_ambientes_depois')
      await esc()
    }
    await esc()
    await page.waitForTimeout(600)
  }
  console.log(`${p.key}: capturas em out/explore/`)
  await page.close()
}
await browser.close()
await server.close()
if (fails) process.exit(1)
