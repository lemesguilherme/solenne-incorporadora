// Paradas magnéticas (src/magnet.ts): quando a rolagem para dentro de um capítulo, perto do repouso dele e
// com o repouso à frente no sentido do gesto, a página desliza até o repouso. Build de produção, modo
// normal, no desktop (1536 × 682, roda do mouse) e no celular em pé (390 × 844 @2, dedo na tela).
// Em cada capítulo a rolagem para em vários pontos:
//   - antes do repouso, descendo, e depois do repouso, subindo: tem de pousar no repouso (e, nos capítulos
//     com âncora de repouso, a imagem nítida tem de entrar inteira);
//   - logo depois do repouso, descendo: não volta (quem saiu do repouso não é puxado de volta);
//   - longe do repouso e nas transições entre capítulos: nada é puxado.
// E ainda: um input durante o deslize cancela na hora (roda no sentido contrário, tecla e dedo na tela);
// o teclado sozinho não arma o ímã; com a Etapa 2 aberta e no formulário nada acontece.
// --video grava cada caso em out/magnet/<perfil>_<caso>.mp4 (os quadros que o navegador pintou).
// Uso: npm run build && node scripts/check_magnet.mjs [--video] [--only=desktop|mobile]
import { preview } from 'vite'
import { chromium } from 'playwright'
import { mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import { execFileSync } from 'node:child_process'

const gen = JSON.parse(readFileSync('src/generated.json', 'utf8'))
const SCENES = [...readFileSync('src/timeline.ts', 'utf8').matchAll(/key: '(\w+)'.*?from: ([\d.]+), to: ([\d.]+), rest: ([\d.]+)/g)].map((m) => ({
  key: m[1],
  from: +m[2],
  to: +m[3],
  rest: +m[4],
}))
const REST_STILL = { cobertura: 'a0213', lazer: 'a0435' }
const video = process.argv.includes('--video')
const only = (process.argv.find((a) => a.startsWith('--only=')) ?? '').slice(7)
const PROFILES = [
  { key: 'desktop', viewport: { width: 1536, height: 682 }, dpr: 1, mobile: false },
  { key: 'mobile', viewport: { width: 390, height: 844 }, dpr: 2, mobile: true },
].filter((p) => !only || p.key === only)
const OUT = 'out/magnet'
mkdirSync(OUT, { recursive: true })

// os pontos de parada de cada capítulo: [nome, vh, sentido, pousa no repouso?]
const cases = []
for (const s of SCENES.filter((s) => s.key !== 'maquete')) {
  const len = s.to - s.from
  const inside = (v) => v >= s.from + 10 && v <= s.to - 3
  const add = (name, v, dir, lands) => inside(v) && cases.push({ scene: s, name: `${s.key}_${name}`, v, dir, lands })
  add('antes', s.rest - 0.2 * len, 1, true)
  add('depois-subindo', s.rest + 0.2 * len, -1, true)
  add('logo-depois', s.rest + 0.1 * len, 1, false)
  add('longe', s.rest - 0.45 * len, 1, false)
  add('longe-subindo', s.rest + 0.45 * len, -1, false)
  cases.push({ scene: s, name: `${s.key}_transicao`, v: s.from + 4, dir: 1, lands: false })
}
const by = (k) => SCENES.find((s) => s.key === k)
cases.push({ scene: by('lazer'), name: 'lazer_transicao-t3', v: by('lazer').from + 75, dir: 1, lands: false })
cases.push({ scene: by('cobertura'), name: 'cobertura_montante', v: by('cobertura').to - 7, dir: 1, lands: false })

const server = await preview({ preview: { port: 4334, strictPort: true }, logLevel: 'warn' })
const browser = await chromium.launch()
let fails = 0
const ok = (cond, msg) => {
  console.log(`  ${cond ? '✔' : '✖'} ${msg}`)
  if (!cond) fails++
}

for (const p of PROFILES) {
  console.log(`${p.key} ${p.viewport.width}×${p.viewport.height}`)
  const ctx = await browser.newContext({ viewport: p.viewport, deviceScaleFactor: p.dpr, isMobile: p.mobile, hasTouch: p.mobile })
  const page = await ctx.newPage()
  const cdp = await ctx.newCDPSession(page)
  page.on('pageerror', (e) => ok(false, `pageerror ${e.message}`))
  await page.goto('http://localhost:4334/?perf')
  await page.waitForFunction(() => !document.body.classList.contains('is-loading'), null, { timeout: 60000 })
  await page.waitForTimeout(800)

  const vh = () => page.evaluate(() => window.__tl.time())
  const state = () => page.evaluate(() => window.__magnet.state)
  const pxPerVh = await page.evaluate(() => {
    const st = window.__tl.scrollTrigger
    return (st.end - st.start) / window.__tl.duration()
  })
  const jump = (v) =>
    page.evaluate((v) => {
      const st = window.__tl.scrollTrigger
      window.__lenis.scrollTo(st.start + (v / window.__tl.duration()) * (st.end - st.start), { immediate: true, force: true })
    }, v)
  const still = async (max = 40) => {
    let prev = -1
    for (let i = 0; i < max; i++) {
      await page.waitForTimeout(150)
      const v = await vh()
      if (Math.abs(v - prev) < 1e-3 && i > 2 && !(await state()).gliding) break
      prev = v
    }
    await page.waitForTimeout(250)
  }
  // rola `px` (com sinal) e para: roda do mouse no desktop; no celular o dedo arrasta e fica parado antes de soltar
  const finger = { x: 40, y: p.viewport.height * 0.55 }
  const scroll = async (px, { release = true } = {}) => {
    if (!p.mobile) {
      for (let i = 0; i < 3; i++) {
        await page.mouse.wheel(0, px / 0.9 / 3) // o Lenis multiplica a roda por 0,9
        await page.waitForTimeout(30)
      }
      return
    }
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [finger] })
    for (let i = 1; i <= 6; i++) {
      await page.waitForTimeout(20)
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: finger.x, y: finger.y - (px * i) / 6 }] })
    }
    await page.waitForTimeout(140)
    if (release) await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  }
  const STEP = 90 // px do gesto que antecede a parada
  // posiciona um pouco antes do ponto e chega nele com um gesto de verdade
  const stopAt = async (v, dir) => {
    await jump(v - (dir * STEP) / pxPerVh)
    await still()
    await scroll(dir * STEP)
  }

  let shots = []
  let tmp = ''
  cdp.on('Page.screencastFrame', (f) => {
    const file = `${tmp}/${String(shots.length).padStart(5, '0')}.jpg`
    writeFileSync(file, Buffer.from(f.data, 'base64'))
    shots.push({ file, t: f.metadata.timestamp })
    cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => {})
  })
  const rec = async (name, fn) => {
    if (!video) return fn()
    tmp = `${OUT}/_${p.key}_${name}`
    shots = []
    rmSync(tmp, { recursive: true, force: true })
    mkdirSync(tmp, { recursive: true })
    await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 90, everyNthFrame: 1 })
    await fn()
    await page.waitForTimeout(200)
    await cdp.send('Page.stopScreencast')
    if (shots.length > 1) {
      const list = shots.map((f, i) => `file '${f.file.split('/').pop()}'\nduration ${Math.min(2, Math.max(0.001, (shots[i + 1]?.t ?? f.t + 0.5) - f.t)).toFixed(4)}`).join('\n')
      writeFileSync(`${tmp}/list.txt`, list + `\nfile '${shots[shots.length - 1].file.split('/').pop()}'\n`)
      execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', `${tmp}/list.txt`, '-vf', 'fps=60,scale=iw/2*2:-2:flags=lanczos,pad=ceil(iw/2)*2:ceil(ih/2)*2', '-c:v', 'libx264', '-crf', '18', '-pix_fmt', 'yuv420p', `${OUT}/${p.key}_${name}.mp4`])
    }
    rmSync(tmp, { recursive: true, force: true })
  }

  for (const c of cases) {
    const s = c.scene
    await rec(c.name, async () => {
      const before = (await state()).glides
      await stopAt(c.v, c.dir)
      await still()
      const v = await vh()
      const st = await state()
      const glided = st.glides > before
      if (c.lands) {
        ok(glided && Math.abs(v - s.rest) < 0.3, `${c.name}: parou em ${c.v.toFixed(0)} vh ${c.dir > 0 ? 'descendo' : 'subindo'} e pousou em ${v.toFixed(1)} (repouso ${s.rest})`)
        const name = REST_STILL[s.key]
        if (name) {
          const k = gen.stills.findIndex((x) => x.name === name)
          await page.waitForTimeout(700)
          const a = await page.evaluate((k) => (window.__film.drawn.still === k ? window.__film.drawn.stillAlpha : 0), k)
          ok(a >= 0.99, `${c.name}: a imagem nítida entrou (presença ${a.toFixed(2)})`)
        }
      } else {
        ok(!glided && Math.abs(v - c.v) < 1.5, `${c.name}: parou em ${c.v.toFixed(0)} vh ${c.dir > 0 ? 'descendo' : 'subindo'} e ficou em ${v.toFixed(1)}`)
      }
    })
  }

  // um input durante o deslize cancela na hora
  const C = by('cobertura')
  const far = C.rest - 0.25 * (C.to - C.from)
  const glideStart = async () => {
    await stopAt(far, 1)
    await page.waitForFunction(() => window.__magnet.state.gliding, null, { timeout: 3000 })
    await page.waitForTimeout(200)
  }
  await rec('cancela-contrario', async () => {
    await glideStart()
    await scroll(-STEP)
    const g = (await state()).gliding
    await still()
    const v = await vh()
    ok(!g && v < C.rest - 5, `gesto no sentido contrário durante o deslize: cancelou e ficou em ${v.toFixed(1)} vh (repouso ${C.rest})`)
  })
  await rec('cancela-mesmo-sentido', async () => {
    await glideStart()
    const v0 = await vh()
    if (p.mobile) {
      // o dedo encosta e fica: a página para onde está
      await scroll(0, { release: false })
      const g = (await state()).gliding
      await page.waitForTimeout(900)
      const v = await vh()
      ok(!g && v < C.rest - 3, `dedo na tela durante o deslize: parou em ${v.toFixed(1)} vh (estava em ${v0.toFixed(1)}, repouso ${C.rest})`)
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    } else {
      await page.keyboard.press('ArrowUp')
      const g = (await state()).gliding
      await page.waitForTimeout(900)
      const v = await vh()
      ok(!g && v < C.rest - 3, `tecla durante o deslize: cancelou e ficou em ${v.toFixed(1)} vh (estava em ${v0.toFixed(1)}, repouso ${C.rest})`)
    }
    await still()
  })

  if (!p.mobile) {
    // teclado sozinho não arma o ímã
    await jump(C.rest - 20)
    await still()
    const before = (await state()).glides
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('ArrowDown')
    await still()
    ok((await state()).glides === before && (await vh()) < C.rest - 5, `navegação por teclado: duas setas e a página fica onde parou (${(await vh()).toFixed(1)} vh)`)
  }

  // Etapa 2 aberta: o Lenis está parado e nada desliza
  const P = by('pavimentos')
  await jump(P.rest - 20)
  await still()
  const before2 = (await state()).glides
  const btn = page.locator('[data-explore]').first()
  if (await btn.isVisible().catch(() => false)) {
    if (p.mobile) await btn.tap()
    else await btn.click()
    await page.waitForTimeout(1500)
    const stopped = await page.evaluate(() => window.__lenis.isStopped)
    if (!p.mobile) await page.mouse.wheel(0, 120)
    await page.waitForTimeout(900)
    ok(stopped && (await state()).glides === before2, `Etapa 2 aberta: nenhum deslize (Lenis parado: ${stopped})`)
    await page.keyboard.press('Escape')
    await page.waitForTimeout(800)
  } else ok(false, 'botão da Etapa 2 não está visível no repouso de Pavimentos')

  // formulário e rodapé: fora da pista do filme
  const before3 = (await state()).glides
  await page.evaluate(() => window.__lenis.scrollTo(window.__tl.scrollTrigger.end + 200, { immediate: true, force: true }))
  await still()
  await scroll(STEP)
  await still()
  ok((await state()).glides === before3, 'formulário e rodapé: nenhum deslize depois de rolar e parar')
  await ctx.close()
}
await browser.close()
await server.close()
console.log(fails ? `\n${fails} falha(s)` : '\nparadas magnéticas: tudo certo')
process.exit(fails ? 1 : 0)
