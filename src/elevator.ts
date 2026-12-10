// Painel de elevador: um botão por capítulo; o do capítulo atual fica aceso (aria-current).
// Teclado: as setas (e Home/End) percorrem os andares com o foco; Enter/Espaço leva até o andar.
// Celular: o painel fica recolhido atrás do botão "Andares" do cabeçalho, que mostra o andar atual;
// tocar abre a lista (alvos de 44 px), escolher um andar fecha. Esc ou tocar fora também fecham.
type Opts = { go: (key: string) => void; mobile: boolean }

export function setupElevator({ go, mobile }: Opts) {
  const nav = document.querySelector<HTMLElement>('.elevator')!
  const toggle = document.querySelector<HTMLButtonElement>('.lift')!
  const lift = toggle.querySelector<HTMLElement>('[data-lift]')!
  const floors = [...nav.querySelectorAll<HTMLButtonElement>('[data-floor]')]
  const label = (b: HTMLButtonElement) => b.querySelector('.elevator__name')!.textContent!
  let current = floors[0]

  const open = (on: boolean) => {
    nav.classList.toggle('is-open', on)
    toggle.setAttribute('aria-expanded', String(on))
    if (on) (current ?? floors[0]).focus()
  }
  toggle.addEventListener('click', () => open(!nav.classList.contains('is-open')))
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && nav.classList.contains('is-open')) {
      open(false)
      toggle.focus()
    }
  })
  document.addEventListener('pointerdown', (e) => {
    if (nav.classList.contains('is-open') && !nav.contains(e.target as Node) && !toggle.contains(e.target as Node)) open(false)
  })

  floors.forEach((b, i) => {
    b.setAttribute('aria-label', `${label(b)}, andar ${b.querySelector('.elevator__n')!.textContent}`)
    b.addEventListener('click', () => {
      go(b.dataset.floor!)
      if (mobile) open(false)
    })
    b.addEventListener('keydown', (e) => {
      const k = e.key
      let j = -1
      if (k === 'ArrowDown' || k === 'ArrowRight') j = (i + 1) % floors.length
      else if (k === 'ArrowUp' || k === 'ArrowLeft') j = (i - 1 + floors.length) % floors.length
      else if (k === 'Home') j = 0
      else if (k === 'End') j = floors.length - 1
      if (j < 0) return
      e.preventDefault()
      floors[j].focus()
    })
  })

  return {
    set(key: string) {
      floors.forEach((b) => {
        const on = b.dataset.floor === key
        if (on) {
          b.setAttribute('aria-current', 'step')
          current = b
        } else b.removeAttribute('aria-current')
      })
      lift.textContent = current.querySelector('.elevator__n')!.textContent
      toggle.setAttribute('aria-label', `Andares (agora: ${label(current)})`)
    },
  }
}
