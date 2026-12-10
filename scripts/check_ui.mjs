// Interações de ponta a ponta no build de produção, modo normal (Lenis, preloader):
//   celular (toques reais pelo CDP, Input.dispatchTouchEvent): abre o painel de andares, vai até a
//     Sala, toca num hotspot (a gaveta troca a ficha), abre "Todos os acabamentos", volta aos
//     Pavimentos e toca na aba Garden, toca no CTA e preenche o formulário até o sucesso;
//   desktop (só teclado): Tab até o painel, setas, Enter leva ao andar; abas com setas; envio vazio
//     mostra os erros e põe o foco no primeiro campo.
// Uso: npm run build && node scripts/check_ui.mjs
import { preview } from 'vite'
import { chromium } from 'playwright'

const server = await preview({ preview: { port: 4325, strictPort: true }, logLevel: 'warn' })
const browser = await chromium.launch()
let fails = 0
const ok = (cond, msg) => {
  console.log(`  ${cond ? '✔' : '✖'} ${msg}`)
  if (!cond) fails++
}
const settle = async (page) => {
  let prev = -1
  for (let k = 0; k < 60; k++) {
    await page.waitForTimeout(120)
    const y = await page.evaluate(() => window.scrollY)
    if (Math.abs(y - prev) < 0.5) break
    prev = y
  }
  await page.waitForTimeout(300)
}
const vh = (page) => page.evaluate(() => window.__tl.time())

// ---------- celular ----------
{
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true })
  const page = await ctx.newPage()
  page.on('pageerror', (e) => ok(false, `pageerror ${e.message}`))
  const cdp = await ctx.newCDPSession(page)
  await page.goto('http://localhost:4325/?perf')
  await page.waitForFunction(() => !document.querySelector('.preloader'), null, { timeout: 60000 })
  await page.waitForTimeout(600)
  const tap = async (sel) => {
    // elementos do formulário rolam com a página: traz para a tela antes do toque
    if (await page.locator(sel).first().evaluate((el) => !!el.closest('.visita'))) {
      await page.locator(sel).first().scrollIntoViewIfNeeded()
      await page.waitForTimeout(300)
    }
    const b = await page.locator(sel).first().boundingBox()
    if (!b) throw new Error(`sem caixa: ${sel}`)
    const p = { x: b.x + b.width / 2, y: b.y + b.height / 2 }
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [p] })
    await page.waitForTimeout(60)
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    await page.waitForTimeout(250)
  }
  console.log('celular 390×844 (toque pelo CDP)')
  await tap('.lift')
  ok(await page.locator('.elevator.is-open').isVisible(), 'o botão Andares abre o painel')
  const target = await page.locator('.elevator [data-floor="sala"]').boundingBox()
  ok(target.height >= 44, `alvo de toque dos andares: ${target.height.toFixed(0)} px`)
  await tap('.elevator [data-floor="sala"]')
  await settle(page)
  ok(!(await page.locator('.elevator.is-open').count()), 'escolher um andar fecha o painel')
  const v1 = await vh(page)
  ok(Math.abs(v1 - 652) < 3, `o elevador leva à Sala (repouso 652 vh; chegou a ${v1.toFixed(0)})`)
  ok((await page.locator('[data-lift]').textContent()) === '24', 'o botão mostra o andar atual (24)')
  const before = await page.locator('[data-now-t]').textContent()
  const vis = await page.evaluate(() => [...document.querySelectorAll('.spot')].map((s, i) => [i, !s.classList.contains('is-off') && +s.style.opacity > 0.5]).filter((x) => x[1]).map((x) => x[0]))
  const pickI = vis.find((i) => i !== 0) ?? vis[0]
  ok(vis.length > 0, `hotspots visíveis no quadro: ${vis.length}`)
  if (pickI !== undefined) {
    await tap(`.spot[data-i="${pickI}"] .spot__dot`)
    const after = await page.locator('[data-now-t]').textContent()
    ok(after !== before || vis.length === 1, `tocar num hotspot troca a ficha da gaveta ("${after}")`)
  }
  await tap('.sala-sheet__all')
  ok(await page.locator('#acabamentos').isVisible(), '"Todos os acabamentos" abre a lista')
  await tap('.lift')
  await tap('.elevator [data-floor="pavimentos"]')
  await settle(page)
  await tap('#tab-garden')
  await settle(page)
  ok((await page.locator('#tab-garden').getAttribute('aria-selected')) === 'true', 'a aba Garden fica selecionada pelo toque')
  ok((await page.locator('[data-f="floor"]').textContent()).startsWith('1º'), 'a ficha mostra o garden')
  await tap('.lift')
  await tap('.elevator [data-floor="rooftop"]')
  await settle(page)
  await tap('.s-roof .btn')
  await settle(page)
  const formTop = await page.evaluate(() => document.querySelector('#visita').getBoundingClientRect().top)
  ok(Math.abs(formTop) < 4, `o CTA leva ao formulário (topo a ${formTop.toFixed(0)} px)`)
  ok(await page.evaluate(() => document.activeElement?.id === 'v-nome'), 'e põe o foco no nome')
  ok((await page.locator('input[name="tipo"][value="Garden"]').isChecked()), 'a tipologia vem do seletor (Garden)')
  await page.locator('#v-nome').fill('Marina Duarte')
  await page.locator('#v-whats').pressSequentially('11987654321')
  ok((await page.locator('#v-whats').inputValue()) === '(11) 98765-4321', 'máscara do WhatsApp')
  await page.locator('#v-email').fill('marina@exemplo.com.br')
  await tap('.chip:has(input[value="pôr do sol"])')
  await tap('.check')
  await tap('.visit-form__submit')
  const pend = await page.evaluate(() => [...document.querySelectorAll('.field__error:not([hidden])')].map((e) => e.id + ': ' + e.textContent))
  if (pend.length) console.log('    erros pendentes:', pend.join(' | '))
  ok((await page.locator('.btn__label').textContent()) === 'Enviando…', 'estado de envio')
  await page.waitForTimeout(1200)
  ok(await page.locator('.visit-done').isVisible(), 'cartão de sucesso')
  ok((await page.locator('.visit-done__text').textContent()).includes('Marina, a visita ao Garden ficaria para o pôr do sol'), 'resumo do pedido no cartão')
  await ctx.close()
}

// ---------- desktop, só teclado ----------
{
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  page.on('pageerror', (e) => ok(false, `pageerror ${e.message}`))
  await page.goto('http://localhost:4325/?perf')
  await page.waitForFunction(() => !document.querySelector('.preloader'), null, { timeout: 60000 })
  await page.waitForTimeout(800)
  console.log('desktop 1440×900 (teclado)')
  await page.locator('.elevator [data-floor="maquete"]').focus()
  for (let k = 0; k < 3; k++) await page.keyboard.press('ArrowDown')
  ok(await page.evaluate(() => document.activeElement?.dataset.floor === 'cobertura'), 'setas percorrem os andares')
  await page.keyboard.press('Enter')
  await settle(page)
  const v = await vh(page)
  ok(Math.abs(v - 470) < 3, `Enter leva à Cobertura (repouso 470 vh; chegou a ${v.toFixed(0)})`)
  ok((await page.locator('.elevator [aria-current]').getAttribute('data-floor')) === 'cobertura', 'o andar acende no painel')
  await page.keyboard.press('End')
  ok(await page.evaluate(() => document.activeElement?.dataset.floor === 'rooftop'), 'End vai ao último andar')
  await page.locator('.elevator [data-floor="pavimentos"]').focus()
  await page.keyboard.press('Enter')
  await settle(page)
  await page.locator('#tab-tipo').focus()
  await page.keyboard.press('ArrowRight')
  await settle(page)
  ok((await page.locator('#tab-cobertura').getAttribute('aria-selected')) === 'true', 'setas nas abas trocam a tipologia')
  await page.locator('.elevator [data-floor="sala"]').focus()
  await page.keyboard.press('Enter')
  await settle(page)
  await page.locator('.spot[data-i="3"] .spot__dot').focus()
  ok(await page.locator('#spot-3').isVisible(), 'foco num hotspot abre a ficha')
  await page.keyboard.press('Escape')
  ok(!(await page.locator('#spot-3').isVisible()), 'Esc fecha a ficha')
  await page.evaluate(() => document.querySelector('#visita').scrollIntoView())
  await page.locator('.visit-form__submit').focus()
  await page.keyboard.press('Enter')
  ok(await page.evaluate(() => document.activeElement?.id === 'v-nome'), 'envio vazio leva o foco ao primeiro erro')
  const errs = await page.locator('.field__error:not([hidden])').count()
  // a tipologia já veio marcada pela aba escolhida no seletor: 5 erros
  ok(errs === 5, `mensagens de erro visíveis: ${errs} (a tipologia veio do seletor)`)
  await page.keyboard.type('Ana')
  await page.keyboard.press('Tab')
  ok((await page.locator('#v-nome-err').isHidden()), 'o erro some assim que o campo fica certo')
  await page.locator('#v-whats').fill('11 1234')
  await page.locator('#v-whats').blur()
  ok((await page.locator('#v-whats-err').textContent()).startsWith('Confira'), 'número incompleto: mensagem específica')
  await page.close()
}

await browser.close()
await new Promise((r) => server.httpServer.close(r))
console.log(fails ? `\nFALHOU: ${fails}` : '\nOK: todas as interações')
process.exit(fails ? 1 : 0)
