// Os quadros com fantasma da fonte (maquete e torre sobrepostas etc.) nunca podem aparecer na tela.
// 1) Arquivos: nenhum quadro publicado (public/frames*, .webp e .avif, stills) vem de um trecho com fantasma.
// 2) Tela: percorre o filme inteiro no scroll (modo gravação, posição determinística, com a mistura
//    de vizinhos sempre ligada, que é o pior caso), no desktop e no celular em pé, e confere a cada
//    passo tudo o que o canvas desenhou: o quadro, o vizinho misturado, a imagem de repouso e o quadro
//    congelado da cortina (T1). Nenhum pode vir de um fantasma, e nenhuma mistura pode atravessar um
//    corte (misturar os dois lados de um corte recriaria o fantasma).
// Uso: node scripts/check_ghosts.mjs [--url=https://…]   (sai com código 1 se falhar; com --url, testa a
// URL publicada em vez do servidor local)
import { createServer } from 'vite'
import { chromium } from 'playwright'
import { readFileSync, readdirSync } from 'node:fs'
import { execFileSync } from 'node:child_process'

const gen = JSON.parse(readFileSync('src/generated.json', 'utf8'))
// os trechos com fantasma vêm do próprio pipeline (scripts/build_frames.py, GHOSTS)
const py = readFileSync('scripts/build_frames.py', 'utf8')
const GHOSTS = {}
for (const m of py.match(/GHOSTS = \{([^}]+)\}/)[1].matchAll(/"(c\d)": \[([^\]]*)\]/g)) {
  GHOSTS[m[1]] = [...m[2].matchAll(/\((\d+), (\d+)\)/g)].map((x) => [+x[1], +x[2]])
}
const src = [] // quadro do site (1-based) → [vídeo, quadro da fonte]
const group = []
let g = 0
for (const s of gen.frames.segments) {
  if (s.cut) g++
  for (let n = s.src[0], i = s.from; i <= s.to; n++, i++) (src[i] = [s.video, n]), (group[i] = g)
}
const isGhost = (i) => {
  const [v, n] = src[i]
  return GHOSTS[v].some(([a, b]) => n >= a && n <= b)
}
let fails = 0
const fail = (msg) => {
  fails++
  if (fails <= 30) console.log('  ✖', msg)
}

console.log('Trechos com fantasma:', JSON.stringify(GHOSTS))
console.log('1) Arquivos publicados')
for (const dir of ['frames', 'frames-l', 'frames-m', 'frames-mp']) {
  const files = readdirSync(`public/${dir}`).filter((f) => /\.(webp|avif)$/.test(f))
  for (const f of files) {
    const i = parseInt(f, 10)
    if (!src[i]) fail(`${dir}/${f} não está no mapa`)
    else if (isGhost(i)) fail(`${dir}/${f} vem de ${src[i].join('/')}, um quadro com fantasma`)
  }
  console.log(`   ${dir}: ${files.length} arquivos, nenhum de fantasma? ${fails === 0 ? 'sim' : 'NÃO'}`)
}
for (const s of [...gen.stills, ...(gen.fixed ?? [])]) if (isGhost(s.frame)) fail(`imagem ${s.name} vem de um fantasma`)

const tl = readFileSync('src/timeline.ts', 'utf8')
const TOTAL = +tl.match(/TOTAL = (\d+)/)[1]
const PROFILES = [
  { key: 'desktop 1440×900', viewport: { width: 1440, height: 900 }, dpr: 1, mobile: false },
  { key: 'celular em pé 390×844', viewport: { width: 390, height: 844 }, dpr: 2, mobile: true },
]
const remote = (process.argv.find((a) => a.startsWith('--url=')) ?? '').slice(6).replace(/\/$/, '')
const server = remote ? null : await createServer({ server: { port: 5198, strictPort: true }, logLevel: 'warn' })
await server?.listen()
const base = remote || 'http://localhost:5198'
const browser = await chromium.launch()
console.log('2) Tela (scroll do começo ao fim)')
for (const p of PROFILES) {
  const page = await browser.newPage({ viewport: p.viewport, deviceScaleFactor: p.dpr, isMobile: p.mobile, hasTouch: p.mobile })
  page.on('pageerror', (e) => fail(`pageerror ${e.message}`))
  await page.goto(`${base}/?rec=1&drive=1`)
  await page.waitForFunction(() => window.__rec && window.__film)
  await page.evaluate(() => window.__rec.ready)
  // passo fino (0,25 vh) em tudo: os cortes e a cortina passam em poucos vh
  const seen = await page.evaluate(async (total) => {
    const out = []
    for (let v = 0; v <= total; v += 0.25) {
      window.__rec.seekVh(v)
      const d = window.__film.drawn
      out.push([v, d.a, d.b, d.still >= 0 && d.stillAlpha > 0.01 ? window.__film.stills[d.still].frame : -1, d.top])
    }
    return out
  }, TOTAL)
  const used = new Set()
  for (const [v, a, b, st, top] of seen) {
    for (const [i, what] of [[a, 'quadro'], [b, 'vizinho misturado'], [st, 'repouso'], [top, 'cortina']]) {
      if (i < 1) continue
      used.add(i)
      if (isGhost(i)) fail(`${p.key} @${v}vh: ${what} ${i} vem de ${src[i].join('/')} (fantasma)`)
    }
    if (a > 0 && b > 0 && group[a] !== group[b]) fail(`${p.key} @${v}vh: mistura ${a}+${b} atravessa um corte`)
    if (a > 0 && st > 0 && group[a] !== group[st]) fail(`${p.key} @${v}vh: repouso ${st} sobre ${a}, através de um corte`)
  }
  console.log(`   ${p.key}: ${seen.length} posições, ${used.size} quadros diferentes desenhados`)
  await page.close()
}

// 3) Ambientes (Etapa 2): os filmes de passagem. Os arquivos são conferidos quadro a quadro contra a
//    fonte (scripts/build_ambientes.py --verify: nenhum quadro publicado vem de um trecho de fusão) e,
//    na tela, a emenda de cada filme tem de acontecer com o montante cobrindo a tela inteira.
if (!remote) {
  console.log('3) Ambientes: arquivos dos filmes')
  try {
    const out = execFileSync('python', ['-X', 'utf8', 'scripts/build_ambientes.py', '--verify'], { encoding: 'utf8' })
    console.log('   ' + out.trim().split('\n').pop())
  } catch (e) {
    fail(`filmes dos ambientes: ${(e.stdout || e.message).trim().split('\n').slice(-3).join(' | ')}`)
  }
}
{
  const amb = JSON.parse(readFileSync('src/ambientes.json', 'utf8'))
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } })
  page.on('pageerror', (e) => fail(`pageerror ${e.message}`))
  await page.goto(`${base}/?rec=1&drive=1&perf=1`)
  await page.waitForFunction(() => window.__rec && window.__film)
  await page.evaluate(() => window.__rec.ready)
  await page.evaluate(() => window.__rec.seekVh(292))
  await page.locator('[data-explore]').click()
  await page.waitForSelector('.ex')
  await page.waitForTimeout(900)
  await page.locator('.ex__go').click()
  await page.waitForSelector('.pl')
  await page.waitForTimeout(1600)
  console.log('   Ambientes: a emenda atrás do montante')
  for (const [from, to] of [['sala', 'cozinha'], ['cozinha', 'sala'], ['suite', 'banho'], ['banho', 'suite'], ['sala', 'terraco']]) {
    const clip = amb.clips[`${from}-${to}`]
    if (!(await page.locator('.rm').count())) await page.locator(`.pl [data-amb="${from}"]`).click()
    else await page.evaluate((k) => window.__rooms.go(k), from)
    await page.waitForFunction((k) => window.__rooms && window.__rooms.cur === k && !window.__rooms.busy, from, { timeout: 40000 })
    // a cada quadro de tela: o tempo do filme e se o montante cobre a tela
    const log = await page.evaluate(
      ({ to }) =>
        new Promise((done) => {
          const v = window.__rooms.video
          const bar = document.querySelector('.rm__bar')
          const rows = []
          const tick = () => {
            const r = bar.getBoundingClientRect()
            const covers = getComputedStyle(bar).visibility === 'visible' && r.left <= 0 && r.top <= 0 && r.right >= innerWidth && r.bottom >= innerHeight
            if (!v.hidden && !v.paused) rows.push([v.currentTime, covers])
            if (window.__rooms.cur === to && !window.__rooms.busy) return done(rows)
            requestAnimationFrame(tick)
          }
          window.__rooms.go(to)
          tick()
        }),
      { to },
    )
    if (!log.length) fail(`${from} → ${to}: o filme não tocou`)
    else if (clip.cut == null) console.log(`   ${from} → ${to}: ${log.length} quadros de tela, filme sem emenda`)
    else {
      // quadros de tela vizinhos da emenda (o último antes e o primeiro depois do corte)
      const i = log.findIndex(([t]) => t >= clip.cut)
      const near = log.slice(Math.max(0, i - 2), i + 2)
      const open = near.filter(([, c]) => !c)
      if (i < 0 || open.length) fail(`${from} → ${to}: emenda em ${clip.cut}s visível (${JSON.stringify(near)})`)
      else console.log(`   ${from} → ${to}: emenda em ${clip.cut.toFixed(2)} s coberta pelo montante (${log.filter(([, c]) => c).length} quadros de tela cobertos)`)
    }
  }
  await page.close()
}
await browser.close()
await server?.close()
console.log(fails ? `\nFALHOU: ${fails} problema(s)` : '\nOK: nenhum quadro com fantasma aparece, nenhuma mistura atravessa um corte')
process.exit(fails ? 1 : 0)
