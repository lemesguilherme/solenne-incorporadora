// npm run record → out/reel_16x9.mp4 e out/reel_9x16.mp4 (60 fps, H.264 CRF 17)
// 1. sobe o build de produção (vite preview, pela API do Vite)
// 2. abre o site com ?rec=1&drive=1 em dois perfis e avança o roteiro do scroll quadro a quadro
//    (src/rec.ts), salvando PNGs em out/rec_16x9/ e out/rec_9x16/:
//      16:9  1920 × 1080, desktop
//      9:16  432 × 768 @2,5 = 1080 × 1920, o layout do celular em pé de verdade (recortes em pé,
//            gaveta na base, panorâmica da sala), não o desktop dentro de uma moldura
// 3. ffmpeg: libx264, CRF 17, preset slow, yuv420p, faststart
// Flags: --keep (mantém os PNGs), --encode (só codifica, reaproveitando os PNGs),
//        --only=16x9|9x16, --url=https://… (grava a versão publicada em vez do build local),
//        --from=N (retoma a captura a partir do quadro N, mantendo os PNGs anteriores)
import { preview } from 'vite'
import { chromium } from 'playwright'
import { execFileSync } from 'node:child_process'
import { mkdirSync, rmSync, existsSync } from 'node:fs'
import { join } from 'node:path'

const FPS = 60
const CRF = '17'
const OUT = 'out'
const args = process.argv.slice(2)
const keep = args.includes('--keep')
const encodeOnly = args.includes('--encode')
const only = (args.find((a) => a.startsWith('--only=')) ?? '').slice(7)
const from = Number((args.find((a) => a.startsWith('--from=')) ?? '--from=0').slice(7))
const remote = (args.find((a) => a.startsWith('--url=')) ?? '').slice(6).replace(/\/$/, '')
const PROFILES = [
  { key: '16x9', ctx: { viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 } },
  { key: '9x16', ctx: { viewport: { width: 432, height: 768 }, deviceScaleFactor: 2.5, isMobile: true, hasTouch: true } },
].filter((p) => !only || p.key === only)

try {
  execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' })
} catch {
  console.error('ffmpeg não encontrado. No Windows: winget install ffmpeg (e abra um terminal novo).')
  process.exit(1)
}

if (!encodeOnly) {
  const server = remote ? null : await preview({ preview: { port: 4321, strictPort: true }, logLevel: 'warn' })
  const base = remote || 'http://localhost:4321'
  const browser = await chromium.launch({ args: ['--ignore-gpu-blocklist', '--enable-gpu-rasterization'] })
  try {
    // os dois perfis em paralelo (cada um na sua aba)
    await Promise.all(
      PROFILES.map(async (p) => {
        const dir = join(OUT, `rec_${p.key}`)
        if (!from) rmSync(dir, { recursive: true, force: true })
        mkdirSync(dir, { recursive: true })
        const page = await browser.newPage(p.ctx)
        page.on('pageerror', (e) => console.error(p.key, 'pageerror', e.message))
        await page.goto(`${base}/?rec=1&drive=1`)
        await page.waitForFunction(() => window.__rec)
        await page.evaluate(() => window.__rec.ready)
        await page.evaluate(() => document.fonts.ready)
        const duration = await page.evaluate(() => window.__rec.duration)
        const total = Math.ceil(duration * FPS) + 1
        console.log(`${p.key}: ${total} quadros (${duration} s a ${FPS} fps)`)
        const t0 = Date.now()
        for (let i = from; i < total; i++) {
          await page.evaluate((t) => {
            window.__rec.seek(t)
            return new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
          }, i / FPS)
          await page.screenshot({ path: join(dir, `${String(i).padStart(5, '0')}.png`) })
          if (i % 300 === 0) console.log(`  ${p.key} ${i}/${total} (${((Date.now() - t0) / 1000).toFixed(0)} s)`)
        }
        await page.close()
      }),
    )
  } finally {
    await browser.close()
    if (server) await new Promise((r) => server.httpServer.close(r))
  }
}

for (const p of PROFILES) {
  const dir = join(OUT, `rec_${p.key}`)
  const file = join(OUT, `reel_${p.key}.mp4`)
  console.log(`codificando ${file}…`)
  execFileSync(
    'ffmpeg',
    ['-v', 'error', '-y', '-framerate', String(FPS), '-i', join(dir, '%05d.png'), '-c:v', 'libx264', '-preset', 'slow', '-crf', CRF, '-pix_fmt', 'yuv420p', '-r', String(FPS), '-movflags', '+faststart', file],
    { stdio: 'inherit' },
  )
  if (!keep && existsSync(dir)) rmSync(dir, { recursive: true, force: true })
}
console.log('pronto:', PROFILES.map((p) => `out/reel_${p.key}.mp4`).join(' e '))
