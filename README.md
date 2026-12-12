# Ourela, por Solenne

Site conceito de lançamento imobiliário de alto padrão, contado como um filme que avança com o scroll:
a maquete vira torre, o drone entra na cobertura, a câmera sobe a escada e termina na piscina, à noite.

**[solenne-incorporadora.vercel.app](https://solenne-incorporadora.vercel.app)**

Marca fictícia; imagens ilustrativas. Projeto conceito por LemesCode.

![Demonstração: a maquete vira torre, o seletor de pavimentos, a entrada na sala e o rooftop à noite](docs/demo.gif)

| Maquete | Pavimentos |
| --- | --- |
| ![Hero: a maquete no estúdio e o título](docs/hero.webp) | ![Seletor de pavimentos com o andar aceso na torre](docs/pavimentos.webp) |
| **Rooftop à noite** | **Celular em pé** |
| ![Rooftop à noite com o convite para a visita](docs/rooftop.webp) | <img src="docs/celular.webp" alt="Pavimentos no celular, com a ficha na gaveta da base" width="240"> |

## Destaques

- **Um filme guiado pelo scroll**, em 7 capítulos e 493 quadros, da maquete no estúdio à piscina na hora azul. Onde o vídeo original falha, entra uma transição desenhada: a linha de obra, o pavimento que se abre, o montante do caixilho e o óculo da claraboia.
- **Interação no lugar certo**: um seletor Garden / Tipo / Cobertura acende os andares na própria torre e segue o drone na aproximação. Na sala, seis pontos abrem fichas de acabamento.
- **Celular pensado à parte**: recortes em pé que acompanham o assunto quadro a quadro, fichas numa gaveta na base, panorâmica na sala e um toque que pousa nos capítulos. Calibrado com gestos reais (no máximo 1 capítulo por passada rápida).
- **Rápido**: 59 fps no desktop (1920 × 1080) e 50 fps num celular simulado com CPU 4× mais lenta. O site abre em 2 a 3 s na primeira visita.
- **Acessível**: contraste AA medido em todo texto, a cada 10 vh do scroll (pior caso 4,7:1). O painel de andares, as abas e os pontos funcionam pelo teclado. Com `prefers-reduced-motion`, o filme vira seções estáticas, e o seletor e o formulário continuam funcionando.
- **Verificado por scripts**: nenhum quadro defeituoso aparece na tela, as interações são testadas por toque e por teclado, e a produção é conferida (zero erros, cache de 1 ano nos arquivos estáticos).
- **Do filme ao apartamento**: "Escolha seu andar" abre a fachada interativa, a planta em 3D com a luz do dia de São Paulo, os ambientes com percursos filmados e a vista de cada altura. Nada disso pesa na visita de quem só assiste ao filme.
- **Formulário de visita completo**, só para demonstração: validação campo a campo, máscara de WhatsApp, estados de envio e sucesso, e nada sai da página.

## Como funciona

### O filme

Três vídeos (1080p, 24 fps) e quatro imagens-chave em 2720 px viram uma sequência de quadros AVIF (com
WebP de reserva). Os quadros são desenhados num `<canvas>` fixo, e a posição do scroll escolhe qual quadro
aparece. Entre dois quadros, o site mistura os vizinhos para o movimento ficar liso. Os quadros chegam em
duas fases: um atlas de prévias e o começo do filme liberam o site; depois que a cortina abre, só uma
janela à frente do scroll carrega, no sentido em que a pessoa rola e mais longe quanto mais rápido (com
scroll rápido, 1 quadro a cada 2 ou 4). A prévia cobre o que ainda não chegou. Ninguém baixa o filme
inteiro sem rolar por ele: quem abre e sai baixa uns 2 MB.

### Transições que escondem os defeitos do vídeo

Em quatro trechos, o vídeo original sobrepõe duas imagens: a maquete e a torre, a torre e uma cobertura
de outro desenho, um vaso do terraço sobre a oliveira, a sala sobre a escada. Esses quadros não entram
no site. O filme é feito só de trechos limpos, e cada corte fica atrás de uma transição desenhada:

- **Linha de obra**: a maquete fica parada por cima e a torre real aparece por baixo, conforme uma linha sobe da base ao topo, com o contador de pavimentos.
- **O pavimento se abre**: a faixa acesa da cobertura cresce até ocupar a tela. Ela tem filete de bronze, sombra para dentro e a câmera entrando pela abertura.
- **O montante**: uma coluna de bronze escovado do caixilho passa na frente da câmera. A emenda das duas imagens fica no miolo opaco da coluna.
- **O óculo**: a claraboia da sala cresce até a tela cheia e mostra a escada, com o aro de gesso iluminado de cima.

Nas quatro, uma imagem congelada de antes do corte fica por fora e o filme de depois aparece por
dentro. As duas imagens nunca se misturam (misturar recriaria o defeito), e um script confere isso em
todo o scroll.

### Emendas e imagens-chave

O último quadro de cada vídeo deveria ser igual ao primeiro do seguinte, mas não bate exatamente
com ele: fica deslocado em menos de um pixel e com outro tom. O quadro repetido sai. Os primeiros quadros do vídeo
seguinte são alinhados ao anterior e corrigidos no tom, e as duas correções somem aos poucos.

As imagens-chave são os mesmos quadros dos pontos de repouso, mais nítidas, mas com outra cor. Trocar uma
pela outra daria um pulo de cor. Então os quadros perto de cada repouso recebem só a textura fina da
imagem-chave, alinhada quadro a quadro, e a cor continua a do vídeo.

No estúdio, a vinheta do fundo da maquete é achatada exatamente para a cor da página. Assim, o quadro
pode ficar menor que a tela sem aparecer a borda.

### Resolução

Depois de composto, cada quadro passa por um upscale 2× com Real-ESRGAN e estabilização temporal: o
detalhe fino de cada quadro é misturado ao do anterior, compensado pelo movimento, para a textura não
cintilar no scroll. O tom continua o do quadro composto. Da versão de 3840 px saem as séries de 1920
(desktop), 2560 (telas em que o quadro passa de ~2100 px físicos, como um MacBook) e 1280 (celular
deitado e carga inicial). Cada aparelho baixa só a sua. As imagens de repouso passam pelo mesmo upscale, de
2720 para 4080 px.

Perto de cada repouso a câmera anda pouco, e o quadro é, com erro de fração de pixel, uma homografia do
quadro do repouso. Nesses quadros (`scripts/extend_stills.py`) o detalhe fino vem da própria imagem de
repouso, levada ao quadro por essa homografia, já na grade de 3840 px; o tom continua o do quadro. O alcance
é medido, não fixo: peso total enquanto o erro na pior região do quadro fica abaixo de 0,8 px, caindo em
rampa até zero em 2 px. Assim a nitidez não cai na chegada ao repouso. Os quadros trocados levam uma
versão na URL, porque o cache deles é de 1 ano.

Longe dos keyframes entram as âncoras: quadros do próprio filme refeitos em alta definição (2720 px), no
mesmo enquadramento. Cada uma é conferida antes de entrar (tem de ser o quadro com menos de 1 px de
deslocamento) e ganha um de quatro papéis, conforme o movimento da câmera ali:

- No estúdio a câmera anda devagar: duas âncoras (quadros 30 e 41) viram fonte de detalhe como um keyframe e
  fecham o trecho entre os dois repousos da maquete. Onde duas fontes se alcançam, o quadro leva as duas
  texturas, cada uma com o seu peso, com a energia preservada. A homografia das âncoras é suavizada no tempo,
  mas nunca além de 0,3 px da medida: o vídeo tem um solavanco de verdade ali, e alisá-lo faria a textura
  deslizar.
- Na cobertura e na subida do lazer a câmera anda rápido e a homografia não alcança vizinho nenhum. O quadro
  de repouso de cada capítulo (213 e 435) vira então só imagem de repouso: aparece com o filme parado ali,
  em mistura no fim da desaceleração, e some ao voltar a rolar. Quem atravessa rolando não a vê, porque um
  quadro nítido sozinho entre quadros moles piscaria. O tom é o do quadro do filme e só a textura vem da
  âncora, então a troca não muda cor nem posição.
- Os quadros 200 e 411 são as imagens fixas desses dois capítulos no modo sem animação.
- Na torre, na aproximação, na sala e no fim do rooftop a câmera anda devagar, mas a cena tem paralaxe e uma
  homografia não basta. Ali o detalhe vai por fluxo óptico (`scripts/fluxo.py`): fluxo denso nos dois
  sentidos entre o quadro e o quadro da âncora, o detalhe fino da âncora levado por ele e o tom do próprio
  quadro. Vale só onde a ida e a volta do fluxo batem e o tom confere; em oclusões e bordas que entram em
  cena fica a textura do quadro. O detalhe some aos poucos entre 14 e 30 px de deslocamento da câmera, e
  entre duas âncoras entra a mistura das duas. As fontes são nove âncoras refeitas e os quadros em que a
  homografia já entrega a textura inteira de um keyframe, de onde o detalhe dele segue adiante (o da torre
  chega ao começo do capítulo "A obra"). Na cobertura, na travessia e na subida do lazer a câmera anda de 5
  a 17 px por quadro, cada âncora alcançaria um a três vizinhos, e o quadro tem borrão de movimento: ali
  nada é propagado.

Essas imagens saem de `scripts/build_ancoras.py`, nas mesmas séries das de keyframe (2720, 4080 e o recorte em
pé), em AVIF e WebP, com um hash do conteúdo no nome.

As séries de 1920, 2560 e o recorte em pé saem também em AVIF (q65, 22% a 28% menores que o WebP com a
mesma fidelidade). O site só usa AVIF numa série quando `src/avif.json` diz que ela está completa, e só
se o navegador decodifica; senão, WebP. Quem gera os AVIF e o manifesto é `scripts/build_avif.py`.

### Overlays presos à imagem

A faixa dos andares e os pontos da sala são marcados numa imagem-chave e seguem a câmera: o
deslocamento entre os quadros é medido no build e gravado num manifesto, e a faixa acompanha a torre
enquanto o drone se aproxima.

### Tipografia sem cintilar

Os títulos usam Bodoni Moda, que tem um eixo de tamanho óptico. No tamanho automático, um título de
120 px ganharia traços finos de 0,24 px, que piscam durante as animações. O site escolhe, título a título,
o desenho mais contrastado que ainda mantém o traço fino com pelo menos 1,1 px físico na tela do
aparelho. As linhas animadas só se movem por translação.

### Celular

Em pé, o celular baixa um recorte próprio de cada quadro (a janela de 720 × 1080 px da fonte, em
1080 × 1620 vindos da versão ampliada), centrado no assunto. Nos repousos, o recorte vem da imagem-chave
ampliada, em 1530 × 2295. A pista de scroll fica 30% mais longa no toque. Ao soltar o dedo, o deslize tem
distância proporcional à velocidade e pousa no ponto de repouso à frente, quando ele está perto.

### Paradas magnéticas

Nos trechos de câmera rápida a imagem nítida só existe no repouso do capítulo. Por isso, quando a rolagem
para dentro de um capítulo (roda ou toque, 180 ms sem input e a página parada), com o repouso à frente no
sentido do gesto e a até 36% do comprimento do capítulo, a página desliza até ele em 0,6 a 0,9 s
(`src/magnet.ts`), e a imagem de repouso entra. Quem acabou de passar pelo repouso não é puxado de volta, e
nas bordas do capítulo (as transições) nada é puxado. Qualquer input cancela na hora. Teclado, barra de
rolagem e cliques (painel de andares, CTAs) desarmam o ímã; com a Etapa 2 aberta, no formulário e no rodapé
ele não age. A Maquete fica de fora: o repouso dela é o topo da página. Com `prefers-reduced-motion` ele nem
existe: naquele modo cada capítulo já é uma seção parada com a imagem nítida.

## Etapa 2: andares, planta 3D e ambientes

No capítulo de Pavimentos, o botão **Escolha seu andar** abre a fachada como uma experiência à parte:
escolher o andar, abrir a planta em 3D, entrar nos ambientes e ver como a luz do dia passa por eles.

![O mergulho: da fachada ao andar, à planta em 3D e ao ambiente](docs/mergulho.gif)

| Ficha do andar | Planta em 3D |
| --- | --- |
| ![A fachada com o andar aceso, o trilho de andares e a ficha](docs/andar.webp) | ![Planta da cobertura duplex em corte, com os dois pavimentos](docs/planta-cobertura.webp) |

- **Fachada interativa.** A torre aparece inteira, de frente, do jardim à cobertura: vinte pavimentos. As
  faixas de cada um vêm de `src/floors.json`, medido pelas lajes da própria imagem
  (`scripts/calibrate_floors.py`): as dezoito lajes dos andares tipo são ajustadas em conjunto, de modo que
  uma jardineira ou uma luz isolada não desloca a medida. As faixas são desenhadas num SVG com o sistema de
  coordenadas do quadro, dentro do mesmo retângulo da imagem, e por isso acompanham a torre em qualquer
  tela. Onde a imagem sobra na vertical (tela larga e baixa, ou a gaveta do celular), a fachada desliza só
  o que falta para o andar escolhido e a sua etiqueta ficarem inteiros na tela. O trilho de andares é um
  controle deslizante (setas, Home/End, Page Up/Down; Enter abre a planta) e cada troca é anunciada. No
  celular a ficha vira gaveta.
- **Pontos de vista.** Aérea e Rua entram pelo óculo. Entardecer e Hora azul são a mesma tomada, em duas
  luzes: o script confere que as duas imagens coincidem (menos de meio pixel de diferença) e a troca é um
  crossfade em dois tempos, primeiro o céu, depois as janelas. As imagens da hora azul chegam sozinhas,
  com o navegador ocioso, assim que a fachada termina de abrir (menos com economia de dados ou conexão
  lenta): o clique troca na hora. Se o clique vier antes, o próprio chip mostra o carregamento.
- **Planta em 3D.** As três tipologias são modeladas por script no Blender (`scripts/blender/`, sem
  interface): paredes em corte a 1,20 m, pisos e marcenaria com texturas assadas de até 1024 px, mobília
  numa coleção separada e um nó por ambiente, com nome e área. Saem daí o modelo (glTF com compressão
  meshopt e texturas WebP, de 0,4 a 0,65 MB por tipologia) e o poster, renderizado no Cycles. No site, o
  Three.js é importado só depois do clique em "Explorar planta": a faixa do andar se abre até a tela cheia
  (a mesma transição do filme), o poster aparece na hora e a cena entra por cima quando está pronta. A
  câmera é enquadrada pela caixa do modelo e pela área livre entre o título e a barra de controles, em
  qualquer proporção de tela, e tem limites de órbita e de aproximação; a mobília pode ser retirada e a
  cobertura mostra os dois
  pavimentos, juntos ou um de cada vez. Parada, a cena não redesenha.
- **Luz do dia.** O controle vai das 6h às 19h. A posição do sol é calculada para São Paulo (latitude
  −23,55°) em 21 de dezembro, com declinação e equação do tempo; a cor da luz vai do âmbar ao branco quente
  e, com o sol no horizonte, à hora azul, quando os interiores acendem.
- **Ambientes.** Os pontos da planta abrem a foto do ambiente em tela cheia, com abas e um minimapa. Entre
  sala e terraço, sala e cozinha, suíte e banho, a troca toca o percurso filmado; nos outros pares, o óculo.
  Os percursos são vídeo (H.264 e AV1, 1080p e 720p) e não sequência de quadros: a compressão entre quadros
  entrega cada percurso em 2 a 3 MB, contra cerca de 10 MB em imagens. A volta é um arquivo próprio, com o
  mesmo filme invertido. Dois percursos tinham um trecho com imagem sobreposta: o trecho foi cortado e, no
  instante da emenda, um montante cruza a tela inteira. O título e a legenda trocam no meio da passagem,
  junto com a imagem.
- **Vista do andar.** Um panorama arrastável (mouse, dedo ou setas) com a vista aproximada daquela altura:
  uma fotografia para os andares baixos (1º ao 7º), uma para os do meio (8º ao 14º) e uma para os altos e
  a cobertura (15º ao 20º), com folga para arrastar em qualquer tela.
- **Sem peso para quem não abre.** Nada disso é baixado antes do clique: a visita que só assiste ao filme
  baixa o mesmo que antes. Passar o mouse no botão adianta só o código da fachada.
- **Cache de 1 ano.** Cada imagem, filme e modelo desta etapa leva um hash do conteúdo no nome
  (`torre.3fa9c1d2-l.avif`), posto pelos próprios scripts de build, que gravam o nome nos manifests
  (`src/ambientes.json`, `src/plantas.json`). As pastas são servidas como imutáveis, como o resto do site.
- **Sem WebGL, com placa fraca ou com `prefers-reduced-motion`**, a planta fica no poster, os ambientes
  continuam acessíveis por botões, as trocas viram fades e nenhum vídeo é baixado.

Para refazer os arquivos desta etapa (as fontes ficam em `assets/`, fora do repositório):

```bash
python -X utf8 scripts/build_plans.py        # plantas: modelos, posters, src/plans.json e src/plantas.json (requer o Blender)
python -X utf8 scripts/build_ambientes.py    # fotos, pontos de vista e percursos; --verify confere os vídeos
python -X utf8 scripts/calibrate_floors.py   # faixas dos pavimentos (src/floors.json)
```

O Blender é localizado pela variável `BLENDER`, pelo `PATH` ou pelo caminho padrão de instalação. O poster
usa a GPU (OptiX, depois CUDA) quando há uma, e a CPU quando não há; o resultado é o mesmo, só mais lento.
Os `.blend`, as texturas assadas e os renders ficam em `scripts/.cache/blender`, fora do repositório.

## Stack

- Vite + TypeScript, sem framework
- GSAP (ScrollTrigger, SplitText) e Lenis
- Sequência de quadros WebP num `<canvas>`
- Three.js, carregado sob demanda, para a planta em 3D; modelos feitos no Blender por scripts em Python
- Pipeline de imagem em Python (OpenCV, NumPy) e ffmpeg
- Fontes auto-hospedadas (OFL): Bodoni Moda e Instrument Sans
- Verificações com Playwright; publicação na Vercel

## Rodando localmente

```bash
npm install
npm run dev        # http://localhost:5173
npm run build      # versão de produção em dist/
npm run preview
```

Os quadros já processados estão em `public/`. Para refazer o processamento a partir dos vídeos originais (que
não estão no repositório), use `npm run assets` (Python 3.10+ com numpy, opencv-python e pillow, mais o
ffmpeg). O upscale usa o executável ncnn-vulkan do Real-ESRGAN (release v0.2.5.0, fora do repositório,
em `REALESRGAN_DIR`, padrão `~/tools/realesrgan-ncnn-vulkan`) com o modelo que
`python scripts/upscaler_model.py` prepara (requer torch e pnnx). O resultado fica em cache em
`scripts/.cache/up`, e só os quadros que mudaram passam de novo pela GPU.

Os AVIF saem depois, de forma separada e retomável, a partir desse cache:
`python -X utf8 scripts/build_avif.py` (até 4 processos, nunca apaga os WebP, pula o que já está pronto e
só no fim liga o AVIF em `src/avif.json`). `scripts/extend_stills.py` apaga os AVIF dos quadros que regrava:
rodar o `build_avif.py` em seguida refaz só esses. O mesmo vale para o `scripts/fluxo.py`.

O fluxo óptico (RAFT, `scripts/fluxo_raft.py`) roda num ambiente à parte, com PyTorch e torchvision com CUDA:
`python -m venv .venv-fluxo`, depois `pip install torch torchvision --index-url
https://download.pytorch.org/whl/cu128` e `pip install numpy opencv-python` dentro dele (ou aponte
`FLUXO_PYTHON` para outro Python que os tenha). Os fluxos ficam em cache em `scripts/.cache/fluxo`; com o
cache completo o ambiente não é usado. Em 1080p o RAFT não cabe em 6 GB de memória de vídeo: ele roda em
1440 × 810.

As âncoras refeitas ficam em `assets/ancoras/hd/` (fora do repositório, como as outras fontes);
`scripts/export_ancoras.py` exporta os quadros de origem e a lista com o papel de cada uma.

## Verificações

| Comando | O que garante |
| --- | --- |
| `node scripts/check_ghosts.mjs` | Nenhum quadro com imagem sobreposta aparece, em todo o scroll, no desktop e no celular; nenhuma mistura atravessa um corte; os percursos dos ambientes são conferidos quadro a quadro contra a fonte, e a emenda de cada um acontece com a tela coberta. Com `--url=`, testa a produção |
| `node scripts/check_contrast.mjs [--gl]` | Contraste AA de todo texto visível (menu, painel de andares, textos sobre o filme, fichas), a cada 10 vh, e em cada estado da Etapa 2 (`--gl` inclui a planta em 3D, de dia e na hora azul) |
| `node scripts/check_ui.mjs` | Toques reais no celular e só teclado no desktop: painel de andares, abas, pontos da sala, formulário até o sucesso. Etapa 2: andares, ficha, pontos de vista, vista do andar, planta (3D e poster), mobília, luz do dia, ambientes, voltar e Esc, também com movimento reduzido |
| `node scripts/perf.mjs --gpu [--mobile]` | Quadros por segundo rolando o filme inteiro (celular com CPU 4× mais lenta) |
| `node scripts/preload_time.mjs [--mobile]` | Tempo até o site abrir na primeira visita, com rede emulada |
| `node scripts/traffic.mjs [--mobile]` | MB baixados por tipo de visita (sai em 10 s, rola até a metade, até o fim, rápido) e quantas cabem em 100 GB; `--only=e` mede a visita que abre a planta e três ambientes |
| `node scripts/touch_perf.mjs` | Passadas de dedo reais: fluidez, quantos capítulos cada passada atravessa e onde pousa |
| `node scripts/audit_res.mjs` | Quanto a imagem é ampliada em cada capítulo e em cada tela |
| `node scripts/shot_reduced.mjs` | Com `prefers-reduced-motion`, as seções estáticas e o seletor funcionando |
| `node scripts/check_prod.mjs <url> [--mobile \| --dpr2]` | Produção: nenhum erro de console, nenhuma resposta 4xx/5xx, cache de 1 ano nos estáticos e, parada depois do preloader, só o começo do filme baixado |
| `node scripts/check_fallback.mjs [--mobile]` | Sem AVIF (simulado), o site pede só WebP e desenha tudo; com AVIF, pede AVIF nas séries ligadas |
| `node scripts/shots_explore.mjs` | Capturas de cada estado da Etapa 2 em seis telas (de 1920 × 1080 a 360 × 740); falha se a etiqueta, a ficha ou a maquete saem da área livre |
| `node scripts/pranchas.mjs` | Pranchas de revisão de cada capítulo, com os quadros do meio das transições |
| `python -X utf8 scripts/nitidez.py` | Nitidez de cada quadro em relação à imagem de repouso mais próxima, por trecho |
| `python -X utf8 scripts/prancha_extensao.py` | Extensão das imagens de repouso, antes × depois: prancha em 100% de zoom, vídeo do trecho e fatia no tempo de cada imagem-chave e de cada âncora; `--faixa=12-56` faz o mesmo num trecho que atravessa várias fontes |
| `python -X utf8 scripts/prancha_fluxo.py --antes=… --depois=public` | Detalhe levado por fluxo óptico, antes × depois em cada trecho: pranchas em 100% de zoom, vídeo lado a lado, fatia no tempo e tremor do detalhe fino |
| `node scripts/check_magnet.mjs [--video]` | Paradas magnéticas, no desktop e no celular: parando em vários pontos de cada capítulo a página pousa no repouso (e a imagem nítida entra), não volta para quem já passou, não puxa de longe nem nas transições; um input durante o deslize cancela; teclado, Etapa 2 e formulário ficam de fora |
| `node scripts/check_repouso.mjs [--video]` | Âncoras de repouso: o painel pousa no quadro certo, a imagem entra em mistura e some ao voltar a rolar, e quem atravessa rolando não a vê; grava a tela com e sem a imagem para comparar em 100% |
| `npm run record` | Vídeos de apresentação em 16:9 e 9:16, a 60 fps |

`check_ui`, `check_fallback`, `check_repouso`, `check_magnet`, `perf`, `preload_time`, `traffic`, `touch_perf` usam a versão de produção: rode `npm run build` antes.

### Trechos cortados do vídeo-fonte

| Vídeo | Quadros fora do site | O que havia | Transição |
| --- | --- | --- | --- |
| Cena 1 | 57–92 | maquete e torre sobrepostas | linha de obra |
| Cena 2 | 31–43 | a torre se dissolvendo numa cobertura de outro desenho | o pavimento se abre |
| Cena 2 | 106–117 | um vaso do terraço sobre a oliveira | o montante |
| Cena 3 | 50–63 | a sala sobreposta à escada | o óculo |
| Sala → cozinha | 86–102 | a sala sobreposta à cozinha | o montante |
| Suíte → banho | 52–58 | a parede do banho se desfazendo | o montante |

## Da mesma série

**VANTRA Logística**: o mesmo princípio aplicado a uma transportadora.
[Repositório](https://github.com/lemesguilherme/vantra-logistica) · [site no ar](https://vantra-logistica.vercel.app)

## Licença

Código sob a [licença MIT](LICENSE). As imagens e os vídeos ilustram uma marca fictícia e não estão
licenciados para reuso.
