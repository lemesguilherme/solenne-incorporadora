# Ourela, por Solenne

Site conceito de lançamento imobiliário de alto padrão, contado como um filme ligado ao scroll:
a maquete do estúdio vira a torre ao entardecer, o drone entra na cobertura, a câmera sobe a escada e
o filme termina na piscina de borda infinita, à noite.

**Marca fictícia; imagens ilustrativas. Projeto conceito por LemesCode.**

## Stack

- Vite + TypeScript, sem framework
- GSAP (ScrollTrigger, SplitText) e Lenis
- Sequência de quadros WebP desenhada num `<canvas>` fixo
- Fontes auto-hospedadas (OFL): Bodoni Moda (títulos) e Instrument Sans (texto)

## Comandos

```bash
npm install
npm run assets   # gera os quadros a partir de assets/ (Python 3.10+, numpy, opencv-python, pillow; ffmpeg)
npm run dev
npm run build
```

Verificações (Playwright):

```bash
node scripts/check_ghosts.mjs     # nenhum quadro com fantasma aparece; nenhuma mistura atravessa um corte
node scripts/audit_res.mjs        # ampliação efetiva por capítulo e por tela
node scripts/shots.mjs            # capturas de revisão em out/
python -X utf8 scripts/prancha_emendas.py   # prancha antes/depois de cada emenda em out/
```

## Como o filme é montado (`scripts/build_frames.py`)

**Cortes.** Os três vídeos-fonte (1080p, 24 fps) dissolvem uma imagem na outra em alguns trechos
(maquete e torre sobrepostas, sala sobreposta à escada). Esses quadros não entram no site: o filme é
feito de trechos limpos, e cada corte fica escondido por uma transição desenhada. O runtime nunca mistura
quadros dos dois lados de um corte (isso recriaria o fantasma), e `check_ghosts.mjs` confere.

**Emendas.** O último quadro de cada vídeo deveria ser o primeiro do seguinte, mas foi regerado: deslocado
em ~0,7 px e com outro tom. O quadro repetido sai, e os primeiros quadros do vídeo seguinte são alinhados
por homografia ao último do anterior e corrigidos no tom de baixa frequência, com as duas correções
sumindo em rampa.

**Keyframes.** Os quatro keyframes (2720 px) são os mesmos quadros das emendas e dos repousos, mais
nítidos, mas com outra gradação e outro contraste local. Trocar um pelo outro daria pulo de cor. Então os
quadros perto de cada repouso recebem só a textura fina do keyframe (passa-alta, alinhada quadro a quadro
por ECC e com o ganho igualado ao do vídeo); o tom e a cor continuam os do vídeo. Nos repousos, uma
imagem em 2720 px (com o mesmo princípio) entra por cima do quadro com uma mistura curta.

**Estúdio.** A vinheta do fundo da maquete é achatada para `#D9D5CD`, a cor da página: o canvas some
no fundo e o quadro pode ficar menor que a tela no hero.

**Saídas.**

| Pasta | Conteúdo |
| --- | --- |
| `public/frames/` | 1920 px, desktop |
| `public/frames-m/` | 1280 px, celular deitado e tablet (o celular carrega só os ímpares) |
| `public/frames-mp/` | celular em pé: janela 720 × 1080 da fonte em resolução nativa, centrada no assunto quadro a quadro |
| `public/stills/` | imagens de repouso em 2720 px e o recorte em pé de cada uma |
| `public/frames-p/atlas.webp` | prévias de todos os trechos numa imagem só (o preloader libera o site com ela) |
| `src/generated.json` | mapa dos trechos, caminho do recorte em pé, repousos e prévias |

## Tipografia sem cintilar

Com `font-optical-sizing: auto`, um título de 120 px usaria opsz 96, cujo traço fino tem 0,24 px e pisca
durante as animações. `src/opsz.ts` escolhe, por título, o maior opsz que mantém o traço fino com pelo menos
1,1 px físico no aparelho (depende do tamanho e do DPR). As linhas animadas só se movem por translação, numa
camada própria.

## Repositório

`assets/` (vídeos e keyframes originais), `referencias/` e `out/` não são versionados.

## Licença

Código sob a licença MIT. Imagens e vídeos não são licenciados para reuso.
