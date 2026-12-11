// Contraste (WCAG AA) de todo texto visível ao longo do filme inteiro: cabeçalho (menu), painel de
// elevador e os textos de cada capítulo sobre o filme (títulos, legendas, etiquetas, fichas, gavetas).
// A cada 10 vh (modo gravação, posição determinística):
//   1) lista os textos visíveis e totalmente opacos (o meio de um fade não é estado de leitura), com
//      a caixa justa de cada linha (Range dos nós de texto), a cor e a opacidade efetivas;
//   2) captura a tela com esses textos transparentes (o fundo real: filme + véus + painéis);
//   3) compõe a cor do texto sobre cada pixel de fundo e pega o percentil 5 de cada texto.
// Limite: 4,5:1; 3:1 para texto grande (≥ 24 px, ou ≥ 18,7 px em negrito).
// Depois do filme, os estados da Etapa 2: fachada (três andares), pontos de vista, vista do andar,
// planta (de dia e na hora azul) e cada ambiente.
// Uso: node scripts/check_contrast.mjs [--only=desktop|mobile] [--step=10] [--gl]
import { createServer } from 'vite'
import { chromium } from 'playwright'

const arg = (k, d) => (process.argv.find((a) => a.startsWith(`--${k}=`)) ?? `--${k}=${d}`).split('=')[1]
const only = arg('only', '')
const STEP = Number(arg('step', '10'))
const PROFILES = [
  { key: 'desktop 1440×900', viewport: { width: 1440, height: 900 }, dpr: 1, mobile: false },
  { key: 'celular 390×844', viewport: { width: 390, height: 844 }, dpr: 2, mobile: true },
].filter((p) => !only || p.key.startsWith(only === 'mobile' ? 'celular' : only))

const server = await createServer({ server: { port: 5196, strictPort: true }, logLevel: 'warn' })
await server.listen()
// --gl: mede também a planta em 3D (precisa de placa de vídeo); sem ele, a planta entra pelo poster
const GL = process.argv.includes('--gl')
const browser = await chromium.launch(GL ? { args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'] } : {})
let fails = 0
for (const p of PROFILES) {
  const page = await browser.newPage({ viewport: p.viewport, deviceScaleFactor: p.dpr, isMobile: p.mobile, hasTouch: p.mobile })
  page.on('pageerror', (e) => console.error('pageerror', e.message))
  await page.goto(`http://localhost:5196/?rec=1&drive=1&perf=1&gl=${GL ? 1 : 0}`)
  await page.waitForFunction(() => window.__rec && window.__film)
  await page.evaluate(() => window.__rec.ready)
  const hide = await page.addStyleTag({ content: '/* */' })
  const total = await page.evaluate(() => window.__tl.duration())
  const worst = new Map() // grupo → { ratio, vh, text, need }
  // mede todos os textos visíveis do estado atual; `vh` é o rótulo do estado (posição do filme ou nome)
  const probe = async (vh) => {
    const info = await page.evaluate(() => {
      // Etapa 2: com um diálogo aberto, só a camada de cima é lida
      const top = [...document.querySelectorAll('.ex, .pl, .rm, .pano')].pop()
      const groupOf = (el) =>
        top ? `etapa 2: ${top.classList.contains('ex') ? 'fachada' : top.classList.contains('pl') ? 'planta' : top.classList.contains('rm') ? 'ambientes' : 'vista do andar'}` :
        el.closest('.hud') ? 'menu (cabeçalho)' : el.closest('.elevator') ? 'painel de elevador' : el.closest('.sheet, .amen, .spot__card') ? 'fichas e gavetas' : 'textos sobre o filme'
      const out = []
      let k = 0
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        if (!n.textContent.trim()) continue
        const el = n.parentElement
        if (!el || el.closest('.preloader, .visita, .foot, script, style, svg, .visually-hidden')) continue
        if (top && !top.contains(el)) continue
        const cs = getComputedStyle(el)
        if (cs.visibility !== 'visible' || cs.display === 'none') continue
        // texto só para leitores de tela (recortado a zero na tela)
        if (el.closest('.lift__label') && getComputedStyle(el.closest('.lift__label')).clipPath !== 'none') continue
        // opacidade efetiva (produto dos ancestrais)
        let a = 1
        for (let e = el; e; e = e.parentElement) {
          const s = getComputedStyle(e)
          if (s.display === 'none' || (e.hidden && e !== document.body)) a = 0
          a *= parseFloat(s.opacity)
        }
        if (a < 0.97) continue
        const r = document.createRange()
        r.selectNodeContents(n)
        const rects = [...r.getClientRects()].filter((b) => b.width > 2 && b.height > 4 && b.bottom > 0 && b.top < innerHeight && b.right > 0 && b.left < innerWidth)
        if (!rects.length) continue
        // dentro de uma máscara de linha (SplitText) ainda saindo: a linha precisa estar inteira na máscara
        const mask = el.closest('.line-mask')
        if (mask) {
          const m = mask.getBoundingClientRect()
          if (rects.some((b) => b.top < m.top - 1 || b.bottom > m.bottom + 1)) continue
        }
        const [cr, cg, cb, ca = 1] = cs.color.match(/[\d.]+/g).map(Number)
        const size = parseFloat(cs.fontSize)
        const bold = parseInt(cs.fontWeight) >= 700
        el.dataset.ck = '1'
        out.push({
          id: k++,
          text: n.textContent.trim().slice(0, 40),
          group: groupOf(el),
          color: [cr, cg, cb],
          alpha: ca * a,
          need: size >= 24 || (bold && size >= 18.66) ? 3 : 4.5,
          rects: rects.map((b) => [b.left, b.top, b.width, b.height]),
        })
      }
      return out
    })
    if (!info.length) return
    await hide.evaluate((el) => (el.textContent = '[data-ck] { color: transparent !important; -webkit-text-fill-color: transparent !important; text-decoration-color: transparent !important; } [data-ck] * { color: transparent !important; }'))
    const png = (await page.screenshot()).toString('base64')
    await hide.evaluate((el) => (el.textContent = '/* */'))
    const res = await page.evaluate(
      async ({ png, info, dpr }) => {
        document.querySelectorAll('[data-ck]').forEach((e) => delete e.dataset.ck)
        const img = new Image()
        img.src = `data:image/png;base64,${png}`
        await img.decode()
        const c = document.createElement('canvas')
        c.width = img.width
        c.height = img.height
        const g = c.getContext('2d')
        g.drawImage(img, 0, 0)
        const lum = ([r, gg, b]) => {
          const f = (v) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
          return 0.2126 * f(r) + 0.7152 * f(gg) + 0.0722 * f(b)
        }
        const ratio = (a, b) => {
          const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m)
          return (x + 0.05) / (y + 0.05)
        }
        return info.map((t) => {
          const vals = []
          for (const [x, y, w, h] of t.rects) {
            const X = Math.max(0, Math.floor(x * dpr))
            const Y = Math.max(0, Math.floor((y + h * 0.15) * dpr))
            const W = Math.max(1, Math.min(c.width - X, Math.floor(w * dpr)))
            const H = Math.max(1, Math.min(c.height - Y, Math.floor(h * 0.7 * dpr)))
            const d = g.getImageData(X, Y, W, H).data
            for (let i = 0; i < d.length; i += 4 * 3) {
              const bg = [d[i], d[i + 1], d[i + 2]]
              const fg = bg.map((v, k) => t.color[k] * t.alpha + v * (1 - t.alpha))
              vals.push(ratio(fg, bg))
            }
          }
          vals.sort((m, n) => m - n)
          return { ...t, ratio: vals[Math.floor(vals.length * 0.05)] ?? 99 }
        })
      },
      { png, info, dpr: p.dpr },
    )
    for (const t of res) {
      const w = worst.get(t.group)
      const margin = t.ratio / t.need
      if (!w || margin < w.margin) worst.set(t.group, { margin, ratio: t.ratio, need: t.need, vh, text: t.text })
      if (t.ratio < t.need) {
        fails++
        if (fails <= 40) console.log(`  ✖ ${p.key} @${vh}${typeof vh === 'number' ? 'vh' : ''}  ${t.ratio.toFixed(2)}:1 (mín ${t.need})  [${t.group}] "${t.text}"`)
      }
    }
  }
  for (let vh = 0; vh <= total; vh += STEP) {
    await page.evaluate((v) => window.__rec.seekVh(v), vh)
    await page.waitForTimeout(60)
    await probe(vh)
  }
  // ---- Etapa 2: cada estado novo, parado (a planta fica no poster: o fundo é o mesmo do 3D de dia)
  const click = (sel) => page.locator(sel).first().click()
  await page.evaluate(() => window.__rec.seekVh(292))
  await page.waitForTimeout(200)
  await click('[data-explore]')
  await page.waitForSelector('.ex')
  await page.waitForTimeout(1300)
  for (const n of [15, 23, 4]) {
    await page.evaluate((k) => window.__ex.select(k), n)
    await page.waitForTimeout(700)
    await probe(`fachada ${n}º`)
  }
  for (const v of ['noite', 'aerea', 'rua', 'entardecer']) {
    await click(`.ex__views [data-view="${v}"]`)
    await page.waitForTimeout(3400)
    await probe(`ponto de vista ${v}`)
  }
  await click('.ex__pano-btn')
  await page.waitForTimeout(2200)
  await probe('vista do andar')
  await page.keyboard.press('Escape')
  await page.waitForTimeout(500)
  for (const n of [15, 24]) {
    await page.evaluate((k) => window.__ex.select(k), n)
    await click('.ex__go')
    await page.waitForSelector(GL ? '.pl[data-ready]' : '.pl')
    await page.waitForTimeout(2400)
    await probe(`planta ${n}º`)
    if (GL) {
      await page.locator('#pl-hour').fill('19')
      await page.waitForTimeout(600)
      await probe(`planta ${n}º, 19h`)
      await page.locator('#pl-hour').fill('18.5')
      await page.waitForTimeout(600)
      await probe(`planta ${n}º, 18h30`)
    }
    if (n === 15)
      for (const a of ['sala', 'cozinha', 'suite', 'banho', 'terraco']) {
        if (a === 'sala') await click('.pl [data-amb="sala"]')
        else await click(`.rm [data-amb="${a}"]`)
        await page.waitForFunction((k) => window.__rooms && window.__rooms.cur === k && !window.__rooms.busy, a, { timeout: 30000 })
        await page.waitForTimeout(700)
        await probe(`ambiente ${a}`)
      }
    if (n === 15) await page.keyboard.press('Escape')
    await page.waitForTimeout(600)
    await page.keyboard.press('Escape')
    await page.waitForTimeout(1800)
  }
  console.log(`\n${p.key}: pior caso por grupo (percentil 5 dos pixels de fundo)`)
  for (const [g, w] of worst) console.log(`  ${g.padEnd(22)} ${w.ratio.toFixed(2)}:1 (mín ${w.need}:1) em ${w.vh} vh · "${w.text}"`)
  await page.close()
}
await browser.close()
await server.close()
console.log(fails ? `\nFALHOU: ${fails} medições abaixo do mínimo` : '\nOK: todo texto visível passa no AA em todo o scroll e nos estados da Etapa 2')
process.exit(fails ? 1 : 0)
