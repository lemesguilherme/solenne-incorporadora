import type Lenis from 'lenis'
import type ScrollTrigger from 'gsap/ScrollTrigger'
import gsap from 'gsap'
import { SCENES, TOTAL } from './timeline'

// Paradas magnéticas: quando a rolagem para dentro de um capítulo, perto do ponto de repouso dele, a
// página desliza sozinha até o repouso, onde o filme está parado e a imagem nítida entra.
//   - Só depois de roda ou toque, com IDLE ms sem nenhum input e a página praticamente parada.
//   - Só para o repouso do capítulo em que o filme está, a até REACH do comprimento dele, e só se o
//     repouso estiver À FRENTE no sentido do último gesto: quem acabou de sair do repouso não é
//     puxado de volta (um toque de roda ou de seta não prende ninguém ali).
//   - Qualquer input cancela na hora. Roda e toque o Lenis já trata (a roda retoma do ponto em que o
//     deslize está, o dedo na tela zera o movimento); teclado e barra de rolagem são zerados aqui.
//   - Teclado, barra de rolagem e cliques (painel de andares, CTAs, abas) desarmam: quem navega assim
//     decide onde parar. Com o Lenis parado (Etapa 2 aberta), com o foco num campo do formulário ou
//     fora da pista do filme (formulário e rodapé), nada acontece.
//   - A Maquete fica de fora: o repouso dela é o topo da página, e puxar para o topo quem começou a
//     descer seria brigar com o gesto.
// Com prefers-reduced-motion este módulo nem é montado: naquele modo não há filme nem scroll suave, cada
// capítulo já é uma seção parada com a imagem nítida, e um deslize (ou salto) automático só atrapalharia.
const IDLE = 180 // ms sem input
const STILL = 0.6 // px por quadro: abaixo disso a rolagem parou
const REACH = 0.36 // parte do comprimento do capítulo
const MIN = 0.4 // vh: mais perto que isso já está no repouso
const EDGE_IN = 10 // vh depois do começo do capítulo: antes disso o texto ainda está entrando
const EDGE_OUT = 3 // vh antes do fim: o texto já está saindo
const SCROLL_KEYS = new Set(['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' ', 'Tab'])
const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2)

export function setupMagnet(lenis: Lenis, st: ScrollTrigger) {
  let armed = false
  let gliding = false
  let touching = false
  let dir = 1
  let last = 0
  let touchY = 0
  let prev = lenis.animatedScroll
  const state = { glides: 0, target: -1 }

  const input = () => {
    armed = true
    gliding = false
    last = performance.now()
  }
  const disarm = (stop: boolean) => {
    armed = false
    if (gliding && stop) lenis.reset()
    gliding = false
  }

  window.addEventListener(
    'wheel',
    (e) => {
      if (e.ctrlKey || !e.deltaY) return
      dir = Math.sign(e.deltaY)
      input()
    },
    { passive: true },
  )
  window.addEventListener(
    'touchstart',
    (e) => {
      touching = true
      touchY = e.touches[0].clientY
      input()
    },
    { passive: true },
  )
  window.addEventListener(
    'touchmove',
    (e) => {
      const y = e.touches[0].clientY
      if (y !== touchY) dir = y < touchY ? 1 : -1 // dedo sobe = página desce
      touchY = y
      input()
    },
    { passive: true },
  )
  const touchEnd = (e: TouchEvent) => {
    touching = e.touches.length > 0
    last = performance.now()
  }
  window.addEventListener('touchend', touchEnd, { passive: true })
  window.addEventListener('touchcancel', touchEnd, { passive: true })
  window.addEventListener('keydown', (e) => SCROLL_KEYS.has(e.key) && disarm(true))
  // botão do mouse na barra de rolagem (fora da área do documento)
  window.addEventListener('mousedown', (e) => e.clientX >= document.documentElement.clientWidth && disarm(true))
  // um toque rápido ou um clique não é rolagem: quem clicou num controle não é puxado
  window.addEventListener('click', () => disarm(false), true)

  gsap.ticker.add(() => {
    const y = lenis.animatedScroll
    const speed = Math.abs(y - prev)
    prev = y
    if (!armed || touching) return
    if (lenis.isStopped) return void (armed = false)
    if (performance.now() - last < IDLE || speed > STILL) return
    armed = false
    if (y < st.start || y > st.end - 1) return
    if (document.activeElement?.matches('input, textarea, select')) return
    const v = ((y - st.start) / (st.end - st.start)) * TOTAL
    const sc = SCENES.find((s) => v >= s.from && v < s.to)
    // só na janela em que o texto do capítulo está na tela: as bordas são as transições
    if (!sc || sc.key === 'maquete' || v < sc.from + EDGE_IN || v > sc.to - EDGE_OUT) return
    const d = sc.rest - v
    const reach = REACH * (sc.to - sc.from)
    if (Math.abs(d) < MIN || Math.abs(d) > reach || d * dir <= 0) return
    gliding = true
    state.glides++
    state.target = sc.rest
    lenis.scrollTo(st.start + (sc.rest / TOTAL) * (st.end - st.start), {
      duration: 0.6 + 0.3 * Math.min(1, Math.abs(d) / reach),
      easing: ease,
      onComplete: () => (gliding = false),
    })
  })

  return {
    /** para testes: quantos deslizes começaram, o alvo do último (vh) e se há um em curso */
    get state() {
      return { ...state, gliding, armed }
    },
  }
}
