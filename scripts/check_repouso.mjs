// Âncoras de repouso (src/generated.json, stills com "rest": scripts/build_ancoras.py): a imagem nítida
// só pode aparecer com o filme parado no repouso do capítulo. Build de produção, modo normal (Lenis e
// preloader), no desktop (1536 × 682) e no celular em pé (390 × 844 @2). Para cada âncora:
//   1) chegada pelo painel de andares: o filme pousa a menos de 0,3 quadro do repouso, e a imagem entra
//      em mistura (sem salto) até ficar inteira; em AVIF, com o WebP de reserva no mesmo nome;
//   2) troca sem salto: a tela com a imagem e a mesma tela só com o quadro do filme, lado a lado em
//      out/repouso/ (a diferença de tom entre as duas é medida aqui; o resto é para olhar em 100%);
//   3) saída: ao voltar a rolar, a imagem some antes de o filme andar 1,5 quadro;
//   4) passagem: quem atravessa o repouso rolando, em ritmo de leitura, não vê a imagem (a nitidez
//      não pisca).
// --video grava a chegada e a saída em out/repouso/<perfil>_<âncora>.mp4 (os quadros que o navegador
// pintou, no tempo real).
// Uso: npm run build && node scripts/check_repouso.mjs [--video] [--only=desktop|mobile]
import { preview } from 'vite'
import { chromium } from 'playwright'
import { mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import { execFileSync } from 'node:child_process'

const gen = JSON.parse(readFileSync('src/generated.json', 'utf8'))
const SCENE = { a0213: 'cobertura', a0435: 'lazer' } // o capítulo que repousa em cada âncora
const video = process.argv.includes('--video')
const only = (process.argv.find((a) => a.startsWith('--only=')) ?? '').slice(7)
const PROFILES = [
  { key: 'desktop', viewport: { width: 1536, height: 682 }, dpr: 1, mobile: false },
  { key: 'mobile', viewport: { width: 390, height: 844 }, dpr: 2, mobile: true },
].filter((p) => !only || p.key === only)
const OUT = 'out/repouso'
mkdirSync(OUT, { recursive: true })

const server = await preview({ preview: { port: 4333, strictPort: true }, logLevel: 'warn' })
const browser = await chromium.launch()
let fails = 0
const ok = (cond, msg) => {
  console.log(`  ${cond ? '✔' : '✖'} ${msg}`)
  if (!cond) fails++
}
const rests = gen.stills.map((s, k) => ({ ...s, k })).filter((s) => s.rest)
if (!rests.length) ok(false, 'nenhuma âncora de repouso em src/generated.json')

for (const p of PROFILES) {
  for (const s of rests) {
    console.log(`${p.key} ${p.viewport.width}×${p.viewport.height} · ${s.name} (quadro ${s.frame}, ${SCENE[s.name] ?? '?'})`)
    if (!SCENE[s.name]) {
      ok(false, `sem capítulo para ${s.name} (SCENE neste script)`)
      continue
    }
    const ctx = await browser.newContext({ viewport: p.viewport, deviceScaleFactor: p.dpr, isMobile: p.mobile, hasTouch: p.mobile })
    const page = await ctx.newPage()
    const cdp = await ctx.newCDPSession(page)
    page.on('pageerror', (e) => ok(false, `pageerror ${e.message}`))
    const asked = []
    page.on('request', (r) => r.url().includes(`/stills/${s.name}.`) && asked.push(new URL(r.url()).pathname))
    await page.goto('http://localhost:4333/?perf')
    await page.waitForFunction(() => !document.body.classList.contains('is-loading'), null, { timeout: 60000 })
    await page.waitForTimeout(800)
    // registro por quadro pintado: [ms, quadro do filme, presença da âncora]
    await page.evaluate((k) => {
      window.__log = []
      const loop = (t) => {
        const f = window.__film
        window.__log.push([t, f.frame, f.drawn.still === k ? Math.min(1, f.drawn.stillAlpha) : 0])
        requestAnimationFrame(loop)
      }
      requestAnimationFrame(loop)
    }, s.k)
    const log = () => page.evaluate(() => window.__log.splice(0))
    const still = async (frames = 60) => {
      // espera o filme parar (o mesmo quadro por 0,6 s)
      let prev = -1
      for (let i = 0; i < frames; i++) {
        await page.waitForTimeout(200)
        const f = await page.evaluate(() => window.__film.frame)
        if (Math.abs(f - prev) < 1e-4 && i > 2) break
        prev = f
      }
      await page.waitForTimeout(500)
    }
    const tap = async (sel) => {
      const b = await page.locator(sel).first().boundingBox()
      const pt = { x: b.x + b.width / 2, y: b.y + b.height / 2 }
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [pt] })
      await page.waitForTimeout(60)
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
      await page.waitForTimeout(250)
    }
    // rola como a roda do mouse (o Lenis suaviza); no celular, o mesmo passo no scroll da página
    const roll = async (px, ms) => {
      const n = Math.max(1, Math.round(ms / 40))
      for (let i = 0; i < n; i++) {
        if (p.mobile) await page.evaluate((d) => window.scrollBy(0, d), px / n)
        else await page.mouse.wheel(0, px / n)
        await page.waitForTimeout(40)
      }
    }

    // gravação dos quadros pintados (CDP), com o tempo de cada um
    const shots = []
    const tmp = `${OUT}/_${p.key}_${s.name}`
    if (video) {
      rmSync(tmp, { recursive: true, force: true })
      mkdirSync(tmp, { recursive: true })
      cdp.on('Page.screencastFrame', (f) => {
        const file = `${tmp}/${String(shots.length).padStart(5, '0')}.png`
        writeFileSync(file, Buffer.from(f.data, 'base64'))
        shots.push({ file, t: f.metadata.timestamp })
        cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => {})
      })
    }

    // 1) chegada pelo painel
    if (p.mobile) await tap('.lift')
    if (p.mobile) await tap(`.elevator [data-floor="${SCENE[s.name]}"]`)
    else await page.locator(`.elevator [data-floor="${SCENE[s.name]}"]`).click()
    // a gravação começa perto do fim da viagem (o começo é o filme inteiro passando)
    await page.waitForFunction((f) => Math.abs(window.__film.frame - f) < 14, s.frame, { timeout: 30000 })
    if (video) await cdp.send('Page.startScreencast', { format: 'png', everyNthFrame: 1 })
    await still()
    const arrive = await log()
    const at = arrive[arrive.length - 1]
    ok(Math.abs(at[1] - s.frame) < 0.3, `o painel pousa no repouso: quadro ${at[1].toFixed(2)} (âncora no ${s.frame})`)
    ok(at[2] >= 0.99, `parado, a imagem de repouso está inteira (presença ${at[2].toFixed(2)})`)
    const i0 = arrive.findIndex((r) => r[2] > 0.02)
    const i1 = arrive.findIndex((r) => r[2] >= 0.98)
    const steps = arrive.slice(1).map((r, i) => r[2] - arrive[i][2])
    const jump = Math.max(...steps)
    const far = Math.max(0, ...arrive.filter((r) => r[2] > 0.02).map((r) => Math.abs(r[1] - s.frame)))
    ok(i0 >= 0 && i1 > i0 && jump < 0.5, `entra em mistura: ${Math.round(arrive[i1]?.[0] - arrive[i0]?.[0])} ms de 2% a 98%, maior passo ${(100 * jump).toFixed(0)}% por quadro pintado`)
    ok(far < 1.5, `só aparece perto do repouso (a no máximo ${far.toFixed(2)} quadro dele)`)
    const d = await page.evaluate(() => window.__film.detail())
    const src = await page.evaluate((k) => window.__film.stills[k].img.src, s.k)
    ok(d.file === 'repouso' && /\.[0-9a-f]{8}(-[lp])?\.avif$/.test(src), `fonte na tela: ${d.file}, ${src.split('/').pop()} (${d.srcPerLogical.toFixed(2)} px por unidade do quadro)`)
    ok(asked.length === 1, `um pedido só para a imagem: ${asked.join(' ')}`)

    // 2) a mesma tela com e sem a imagem de repouso
    if (video) await cdp.send('Page.stopScreencast')
    await page.screenshot({ path: `${OUT}/${p.key}_${s.name}_repouso.png` })
    await page.evaluate((k) => {
      const f = window.__film
      f.__img = f.stills[k].img
      f.stills[k].img = undefined
      f.dirty = true
    }, s.k)
    await page.waitForTimeout(300)
    await page.screenshot({ path: `${OUT}/${p.key}_${s.name}_quadro.png` })
    await page.evaluate((k) => {
      const f = window.__film
      f.stills[k].img = f.__img
      f.dirty = true
    }, s.k)
    await page.waitForTimeout(600)
    await log()
    if (video) await cdp.send('Page.startScreencast', { format: 'png', everyNthFrame: 1 })
    await page.waitForTimeout(700)

    // 3) saída: volta a rolar
    await log()
    await roll(p.viewport.height * 0.5, 900)
    await still()
    const leave = await log()
    const shown = leave.filter((r) => r[2] > 0.02)
    const farOut = Math.max(0, ...shown.map((r) => Math.abs(r[1] - s.frame)))
    const end = leave[leave.length - 1]
    ok(end[2] === 0 && farOut < 1.5, `ao voltar a rolar a imagem some (${Math.round((shown[shown.length - 1]?.[0] ?? 0) - (shown[0]?.[0] ?? 0))} ms; visível até ${farOut.toFixed(2)} quadro do repouso; o filme foi ao quadro ${end[1].toFixed(1)})`)
    if (video) {
      await page.waitForTimeout(300)
      await cdp.send('Page.stopScreencast')
    }

    // 4) passagem: sobe e desce atravessando o repouso em ritmo de leitura (~65 vh/s), sem parar
    await roll(-p.viewport.height * 0.9, 1200)
    await still()
    await log()
    await roll(p.viewport.height * 1.2, 1800)
    const pass = await log()
    const crossed = pass.some((r) => r[1] < s.frame - 1.5) && pass.some((r) => r[1] > s.frame + 1.5)
    const peak = Math.max(...pass.map((r) => r[2]))
    const speed = pass.filter((r) => Math.abs(r[1] - s.frame) < 3)
    const fps = speed.length > 1 ? Math.abs(speed[speed.length - 1][1] - speed[0][1]) / ((speed[speed.length - 1][0] - speed[0][0]) / 1000) : 0
    ok(crossed && peak < 0.1, `atravessando sem parar (${fps.toFixed(0)} quadros/s no repouso) a imagem não aparece: presença máxima ${(100 * peak).toFixed(0)}%`)

    if (video && shots.length > 1) {
      // cada quadro dura até o seguinte (o navegador só manda quadro quando a tela muda)
      const list = shots.map((f, i) => `file '${f.file.split('/').pop()}'\nduration ${Math.min(2, Math.max(0.001, (shots[i + 1]?.t ?? f.t + 0.5) - f.t)).toFixed(4)}`).join('\n')
      writeFileSync(`${tmp}/list.txt`, list + `\nfile '${shots[shots.length - 1].file.split('/').pop()}'\n`)
      const out = `${OUT}/${p.key}_${s.name}.mp4`
      execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', `${tmp}/list.txt`, '-vf', 'fps=60,pad=ceil(iw/2)*2:ceil(ih/2)*2', '-c:v', 'libx264', '-crf', '12', '-preset', 'slow', '-pix_fmt', 'yuv420p', out])
      rmSync(tmp, { recursive: true, force: true })
      console.log(`  ${out} (${shots.length} quadros pintados)`)
    }
    await ctx.close()
  }
}
await browser.close()
await server.close()
console.log(fails ? `\n${fails} falha(s)` : '\nrepousos: tudo certo')
process.exit(fails ? 1 : 0)
