// Auditoria de resolução: em cada capítulo (repouso e trechos em movimento) e em cada perfil de tela,
// a AMPLIAÇÃO EFETIVA = px físicos da tela ÷ px da imagem-fonte mostrados (1 = nativo; > 1,25×
// começa a amolecer; > 1,6× é ruim). No canvas o detalhe é limitado pelo menor entre a fonte e o
// buffer do canvas (DPR limitado a 2): ampliação = DPR ÷ min(px da fonte por px CSS, DPR do canvas).
// Usa o modo gravação com todos os arquivos completos carregados (o estado estável, sem prévias).
// Uso: node scripts/audit_res.mjs [--only=maquete,obra]
import { createServer } from 'vite'
import { chromium } from 'playwright'
import { readFileSync } from 'node:fs'

const PROFILES = [
  { key: 'iPhone 390×844 @3', viewport: { width: 390, height: 844 }, dpr: 3, mobile: true },
  { key: 'Android 412×915 @2,6', viewport: { width: 412, height: 915 }, dpr: 2.625, mobile: true },
  { key: 'MacBook 1440×900 @2', viewport: { width: 1440, height: 900 }, dpr: 2, mobile: false },
  { key: 'Desktop 1920×1080 @1', viewport: { width: 1920, height: 1080 }, dpr: 1, mobile: false },
]
const tsrc = readFileSync('src/timeline.ts', 'utf8')
let SCENES = [...tsrc.matchAll(/key: '(\w+)', floor: '[^']*', name: '([^']+)', from: (\d+), to: (\d+), rest: (\d+)/g)].map((m) => ({
  key: m[1],
  name: m[2],
  from: +m[3],
  to: +m[4],
  rest: +m[5],
}))
const only = (process.argv.find((a) => a.startsWith('--only=')) ?? '').slice(7)
if (only) SCENES = SCENES.filter((s) => only.split(',').includes(s.key))
// pontos: o repouso e dois pontos em movimento (antes e depois dele, dentro do capítulo)
const POINTS = []
for (const s of SCENES) {
  const a = s.rest > s.from + 10 ? Math.round((s.from + s.rest) / 2) : Math.round(s.from + (s.to - s.from) * 0.35)
  const b = s.rest < s.to - 10 ? Math.round((s.rest + s.to) / 2) : Math.round(s.from + (s.to - s.from) * 0.7)
  POINTS.push({ scene: s.name, vh: a, kind: 'movimento' }, { scene: s.name, vh: s.rest, kind: 'repouso' }, { scene: s.name, vh: b, kind: 'movimento' })
}
const server = await createServer({ server: { port: 5199, strictPort: true }, logLevel: 'warn' })
await server.listen()
const browser = await chromium.launch()
const rows = []
for (const p of PROFILES) {
  const page = await browser.newPage({ viewport: p.viewport, deviceScaleFactor: p.dpr, isMobile: p.mobile, hasTouch: p.mobile })
  page.on('pageerror', (e) => console.error('pageerror', e.message))
  await page.goto('http://localhost:5199/?rec=1&drive=1')
  await page.waitForFunction(() => window.__rec && window.__film)
  await page.evaluate(() => window.__rec.ready)
  for (const pt of POINTS) {
    const r = await page.evaluate((v) => {
      window.__rec.seekVh(v)
      const f = window.__film
      const d = f.detail()
      if (!d) return null
      const rc = f.rect()
      const srcPerCss = d.srcPerLogical / rc.s
      // janela visível, em px da fonte
      const x0 = Math.max((0 - rc.x) / rc.s, d.crop.x)
      const x1 = Math.min((innerWidth - rc.x) / rc.s, d.crop.x + d.crop.w)
      const y0 = Math.max((0 - rc.y) / rc.s, 0)
      const y1 = Math.min((innerHeight - rc.y) / rc.s, 720)
      return {
        frame: Math.round(f.frame),
        file: d.file,
        a: devicePixelRatio / Math.min(srcPerCss, f.dpr),
        srcPerDevice: srcPerCss / devicePixelRatio,
        win: `${Math.round((x1 - x0) * d.srcPerLogical)}×${Math.round((y1 - y0) * d.srcPerLogical)}`,
      }
    }, pt.vh)
    rows.push({ profile: p.key, ...pt, ...r })
  }
  await page.close()
}
await browser.close()
await server.close()

const tag = (a) => (a > 1.6 ? ' ✖' : a > 1.25 ? ' ▲' : '')
const fmt = (a) => a.toFixed(2).replace('.', ',') + '×' + tag(a)
console.log('\nAmpliação efetiva (px físicos ÷ px da fonte; ▲ > 1,25× · ✖ > 1,6×) · arquivo · janela visível em px da fonte\n')
console.log('| capítulo | vh | ponto | ' + PROFILES.map((p) => p.key).join(' | ') + ' |')
console.log('|---|---|---|' + PROFILES.map(() => '---').join('|') + '|')
for (const pt of POINTS) {
  const cells = PROFILES.map((p) => {
    const r = rows.find((x) => x.profile === p.key && x.vh === pt.vh)
    return r?.a ? `${fmt(r.a)} · ${r.file} · ${r.win}` : '–'
  })
  console.log(`| ${pt.scene} | ${pt.vh} | ${pt.kind} | ${cells.join(' | ')} |`)
}
