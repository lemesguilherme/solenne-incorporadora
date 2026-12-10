import type { Ctx } from '../main'
import { seg } from '../film'
import { at } from '../timeline'

// PROVISÓRIO (etapa 1): só o filme corre nos capítulos que ainda não foram desenhados, para o
// scroll ir do começo ao fim e os scripts de verificação percorrerem todos os quadros. Os cortes
// entre trechos ainda são secos aqui; as transições T2 (pavimento que se abre), a do montante na
// travessia do vidro e a T3 (óculo) entram na próxima etapa.
export function later(ctx: Ctx) {
  const { tl, film } = ctx
  const run = (key: string, vh0: number, vh1: number) => {
    const s = seg(key)
    tl.fromTo(film, { frame: s.from }, { frame: s.to, duration: vh1 - vh0, immediateRender: false }, vh0)
  }
  const P = at('pavimentos')
  const C = at('cobertura')
  const Sa = at('sala')
  const L = at('lazer')
  const R = at('rooftop')
  run('approach', P.rest + 30, P.to)
  run('penthouse', C.from, C.to)
  run('living', Sa.from, Sa.rest)
  run('crossing', L.from, L.from + 60)
  run('rooftop', L.from + 60, R.rest)
}
