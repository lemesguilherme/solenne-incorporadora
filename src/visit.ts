// Formulário de visita (demonstração: nenhuma requisição sai da página).
// - Cada campo valida ao sair dele (se já foi mexido) e todos validam no envio. A mensagem fica
//   embaixo do campo, ligada por aria-describedby, com aria-invalid. Digitar nunca é bloqueado:
//   um campo com erro revalida enquanto se digita, para o erro sumir assim que ficar certo.
// - WhatsApp: máscara (11) 98765-4321 aplicada sem roubar o cursor do fim; aceita colar com +55.
// - Tipologia e horário: rádios nativos em forma de chips (setas do teclado e foco de graça). A
//   tipologia vem pré-marcada com a última escolhida no seletor de pavimentos, se a pessoa ainda
//   não tiver escolhido aqui.
// - Envio: "Enviando…" por ~900 ms e um cartão de sucesso no lugar do formulário. Os dados digitados
//   entram no cartão só por textContent.

type Field = HTMLInputElement

const MSG = {
  nome: 'Diga como podemos te chamar.',
  nomeCurto: 'Escreva o nome com pelo menos 2 letras.',
  whats: 'Informe o WhatsApp com DDD.',
  whatsBad: 'Confira o número: DDD e 8 ou 9 dígitos, como (11) 98765-4321.',
  email: 'Informe seu e-mail.',
  emailBad: 'Confira o e-mail: algo como voce@email.com.br.',
  tipo: 'Escolha a tipologia que quer visitar.',
  horario: 'Escolha um período para a visita.',
  ciente: 'Marque para confirmar que entendeu que é uma demonstração.',
}
const TIPO_TXT: Record<string, string> = { Garden: 'ao Garden', Tipo: 'ao Tipo', Cobertura: 'à Cobertura' }
const HORA_TXT: Record<string, string> = { manhã: 'para a manhã', tarde: 'para a tarde', 'pôr do sol': 'para o pôr do sol' }

let pickedTipo: ((v: string) => void) | undefined
/** O seletor de pavimentos avisa a tipologia escolhida (pré-marca o chip, se ainda não houver escolha). */
export const suggestTipo = (v: string) => pickedTipo?.(v)
export const firstVisitField = () => document.querySelector<HTMLInputElement>('#v-nome')

/** Máscara do celular/fixo brasileiro a partir dos dígitos (sem o 55 do país). */
export function maskPhone(raw: string) {
  let d = raw.replace(/\D/g, '')
  if (d.length > 11 && d.startsWith('55')) d = d.slice(2)
  d = d.slice(0, 11)
  if (d.length <= 2) return d.length ? `(${d}` : ''
  const ddd = d.slice(0, 2)
  const n = d.slice(2)
  if (n.length <= 4) return `(${ddd}) ${n}`
  const head = n.length === 9 ? 5 : 4
  return `(${ddd}) ${n.slice(0, head)}-${n.slice(head)}`
}

export function setupVisit() {
  const form = document.querySelector<HTMLFormElement>('.visit-form')
  if (!form) return
  const done = document.querySelector<HTMLElement>('.visit-done')!
  const status = document.querySelector<HTMLElement>('[data-status]')!
  const submit = form.querySelector<HTMLButtonElement>('.visit-form__submit')!
  const label = submit.querySelector<HTMLElement>('.btn__label')!
  const el = (name: string) => form.elements.namedItem(name)
  const nome = el('nome') as Field
  const whats = el('whats') as Field
  const email = el('email') as Field
  const ciente = el('ciente') as Field
  const group = (name: string) => form.querySelector<HTMLElement>(`[data-group="${name}"] .chips`)!
  const radios = (name: string) => [...form.querySelectorAll<HTMLInputElement>(`input[name="${name}"]`)]
  const checked = (name: string) => radios(name).find((r) => r.checked)
  const dirty = new Set<string>()

  const digits = () => whats.value.replace(/\D/g, '')
  const rule: Record<string, () => string> = {
    nome: () => (!nome.value.trim() ? MSG.nome : nome.value.trim().replace(/[^\p{L}]/gu, '').length < 2 ? MSG.nomeCurto : ''),
    whats: () => {
      const d = digits()
      if (!d) return MSG.whats
      const ok = (d.length === 11 && d[2] === '9') || (d.length === 10 && /[2-5]/.test(d[2]))
      return ok && +d.slice(0, 2) >= 11 ? '' : MSG.whatsBad
    },
    email: () =>
      !email.value.trim() ? MSG.email : email.validity.typeMismatch || !/@[^@\s]+\.[^@\s]{2,}$/.test(email.value.trim()) ? MSG.emailBad : '',
    tipo: () => (checked('tipo') ? '' : MSG.tipo),
    horario: () => (checked('horario') ? '' : MSG.horario),
    ciente: () => (ciente.checked ? '' : MSG.ciente),
  }
  const target = (name: string): HTMLElement => (name === 'tipo' || name === 'horario' ? group(name) : (el(name) as Field))

  const show = (name: string, msg: string) => {
    const t = target(name)
    const box = t.closest('.field')!
    const err = box.querySelector<HTMLElement>('.field__error')!
    box.classList.toggle('is-invalid', !!msg)
    if (msg) t.setAttribute('aria-invalid', 'true')
    else t.removeAttribute('aria-invalid')
    err.textContent = msg
    err.hidden = !msg
  }
  const check = (name: string) => {
    const msg = rule[name]()
    show(name, msg)
    return !msg
  }

  // máscara: reescreve o valor e devolve o cursor para depois do mesmo número de dígitos
  whats.addEventListener('input', () => {
    const pos = whats.selectionStart ?? whats.value.length
    const before = whats.value.slice(0, pos).replace(/\D/g, '').length
    whats.value = maskPhone(whats.value)
    let p = 0
    let n = 0
    while (p < whats.value.length && n < before) if (/\d/.test(whats.value[p++])) n++
    if (document.activeElement === whats) whats.setSelectionRange(p, p)
  })

  // sair do campo: valida se ele já foi mexido
  form.addEventListener('focusout', (e) => {
    const t = e.target as HTMLInputElement
    const name = t.name
    if (!(name in rule)) return
    // nos grupos de chips, só ao sair do grupo inteiro (setas trocam de rádio sem sair)
    if ((name === 'tipo' || name === 'horario') && group(name).contains(e.relatedTarget as Node)) return
    if (dirty.has(name)) check(name)
  })
  form.addEventListener('input', (e) => {
    const t = e.target as HTMLInputElement
    if (!(t.name in rule) || t.type === 'radio' || t.type === 'checkbox') return
    dirty.add(t.name)
    if (t.closest('.field')!.classList.contains('is-invalid')) check(t.name)
  })
  // escolher um chip ou marcar a caixa já resolve o erro
  form.addEventListener('change', (e) => {
    const t = e.target as HTMLInputElement
    if (t.type !== 'radio' && t.type !== 'checkbox') return
    dirty.add(t.name)
    check(t.name)
  })

  pickedTipo = (v) => {
    if (dirty.has('tipo') || checked('tipo')?.value === v) return
    const r = radios('tipo').find((x) => x.value === v)
    if (r) r.checked = true
  }

  form.addEventListener('submit', (e) => {
    e.preventDefault()
    if (form.classList.contains('is-busy')) return
    const names = Object.keys(rule)
    names.forEach((n) => dirty.add(n))
    const bad = names.filter((n) => !check(n))
    if (bad.length) {
      const n = bad[0]
      const first = n === 'tipo' || n === 'horario' ? checked(n) ?? radios(n)[0] : (el(n) as Field)
      first.focus()
      status.textContent = `${bad.length === 1 ? 'Um campo precisa' : `${bad.length} campos precisam`} de atenção.`
      return
    }
    form.classList.add('is-busy')
    submit.setAttribute('aria-disabled', 'true')
    label.textContent = 'Enviando…'
    status.textContent = 'Enviando…'
    setTimeout(() => {
      done.querySelector('[data-out="nome"]')!.textContent = nome.value.trim().split(/\s+/)[0]
      done.querySelector('[data-out="tipo"]')!.textContent = TIPO_TXT[checked('tipo')!.value]
      done.querySelector('[data-out="horario"]')!.textContent = HORA_TXT[checked('horario')!.value]
      done.querySelector('[data-out="whats"]')!.textContent = whats.value
      form.hidden = true
      done.hidden = false
      status.textContent = 'Pedido registrado nesta demonstração. Nada foi enviado.'
      done.focus({ preventScroll: true })
      done.animate(
        [
          { opacity: 0, transform: 'translateY(16px)' },
          { opacity: 1, transform: 'none' },
        ],
        { duration: 600, easing: 'cubic-bezier(0.16, 1, 0.3, 1)' },
      )
    }, 900)
  })

  done.querySelector('.visit-done__again')!.addEventListener('click', () => {
    form.reset()
    dirty.clear()
    Object.keys(rule).forEach((n) => show(n, ''))
    form.classList.remove('is-busy')
    submit.removeAttribute('aria-disabled')
    label.textContent = 'Agendar visita'
    status.textContent = ''
    done.hidden = true
    form.hidden = false
    nome.focus()
  })
}
