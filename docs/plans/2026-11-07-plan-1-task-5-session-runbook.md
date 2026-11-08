# Roteiro — sessão de medição (Plano 1, Tarefa 5)

> **Encerrado sem a sessão de medição (usuário, 2026-11-08).** O spike foi fechado;
> os blocos A, B, C e D2/D3 não foram feitos e viraram "observar no uso" (resultados,
> seção "Task 6"). O roteiro fica como registro.

Para abrir durante a sessão. Resultados vão para
`docs/plans/2026-11-07-plan-1-spike-results.md` (o Claude preenche com o que vocês
colarem). Escrito em pt-BR porque é lido ao vivo por quem testa.

**Quem é quem**
- **Eu** = JP, host (`jpst`, 100.64.0.10). Servidores rodam aqui.
- **Amigo** = cri (`friend-pc`).
- **Claude** = lê os CSVs e logs do host, sobe/para servidores quando pedido.

**Ordem = prioridade.** Se a sessão tiver que acabar, o que já foi feito vale. O
bloco A é o essencial. Não repetir: troca de fps no meio do share (já decidido:
fora do v1) e a variante `flags` (descartada).

**Regras para todas as rodadas**
- Usar sempre o app **default** (cabeçalho mostra `variant: default`).
- Quem assiste tem que estar **assistindo a rodada inteira** (dynacast pausa o
  envio sem espectador → números inválidos).
- **Não pausar o vídeo/jogo para copiar stats.** Copiar o bloco **Stats** inteiro
  (o JSON) com o jogo rodando. `freezeCount` é acumulado desde o início do share.
- Ao colar para o Claude, sempre com o rótulo da rodada (ex.: `A2 h264-60`).

**Status:** ⏳ = adiantado sozinho no PC do host (bloco S, 2026-11-08), esperando
resultado; ✅ = feito (resultado em `…-spike-results.md`). Item sem marca = sessão
com o amigo.

---

## S. Adiantado sozinho (2026-11-08, só o PC do host)

Duas instâncias no mesmo PC: **default** compartilha (nome `JP`), a **outra
variante** assiste (nome diferente, ex.: `JP2` — o mesmo nome derruba a primeira
conexão). Usar fone ou mutar o microfone de uma das duas (as duas pegam o mesmo
microfone e tocam a voz da outra → microfonia).

| # | Status | Faz | Copia/envia |
|---|---|---|---|
| S1 | ✅ parcial (excesso não reproduziu localmente; ver resultados) | **Keyframes.** Default: **Share** → 60, H.264, **motion**, tela inteira, com um vídeo de gameplay (YouTube, tela cheia) tocando — o mesmo tipo de conteúdo da 2ª sessão. A outra instância assiste o tempo todo. **Sem pausar o vídeo**, copiar Stats (`sharer`) aos ~15 s, ~30 s e ~60 s, e Stats (`viewer`) aos ~60 s. | `S1 @15s`, `S1 @30s`, `S1 @60s` sharer + `S1 @60s` viewer |
| S2 | ✅ (janela sem pedir permissão; redimensionar = rajada de keyframes; ver resultados) | **D1** (picker de janela), visto pela outra instância. | Igual ao D1 |
| S3 | ✅ (F1, F2, F3, F5 ok; ver resultados) | **F1, F2, F3, F5** (a outra instância faz o papel do Amigo). F4 também vale sozinho, se quiser. | Igual a cada F |

Leitura do S1: `keyFramesEncoded` alto com `pliCount` baixo → keyframes vêm do
próprio encoder (H3′); se o `frameWidth`/`qualityLimitationReason` mudam entre
as cópias, reforça a hipótese de troca de resolução. `pliCount` ≈ keyframes → pedidos
vindos do LiveKit (H2). Se o S1 **não** repetir o excesso de keyframes, o resultado
não fecha a questão: sem rede de verdade não há perda, e o PC está decodificando
também → a checagem da A2 (passo 4) continua valendo.

## 0. Preparação (~10 min, antes do jogo)

| # | Quem | Faz | Copia/envia |
|---|---|---|---|
| 0.1 | Eu | Pede ao Claude "confira os servidores" (ou: `curl.exe -s http://127.0.0.1:7880` → `OK`; `curl.exe -s http://127.0.0.1:3000/health` → `ok`). Se o PC reiniciou, pede "suba os servidores". | — |
| 0.1b | Eu → Amigo | Os dois instalam o `app_0.1.0_x64-setup.exe` novo (build de 2026-11-08 05:34; inclui o seletor "Window audio" do E5 e a opção "Raw audio" do E6, padrão = como antes). Sharer: `qualityLimitationResolutionChanges`/`Durations` e `remote.*`; viewer: `packetsLost`, `jitter`, `totalFreezesDuration`, `framesDropped`. **O Amigo precisa do build novo**: a perda do lado dele na A2 só aparece no Stats de viewer dele. O `remote.*` do meu sharer mede só o trecho até o LiveKit, que roda no meu PC. | — |
| 0.2 | Eu → Amigo | Manda o arquivo `spikes/media-path/measure.ps1` (mesmo jeito do `friend-check.ps1`; ele salva na Área de Trabalho). Só é preciso se ele for compartilhar jogo (bloco B). | — |
| 0.3 | Amigo | Teste rápido do script, num PowerShell normal: `powershell -ExecutionPolicy Bypass -File "C:\Users\Pedro\Desktop\measure.ps1" -Label teste -Samples 2 -IntervalSeconds 2`. Deve imprimir 2 linhas e `wrote C:\Users\Pedro\Desktop\measure-teste.csv`. | A saída (se der erro) |
| 0.4 | Eu e Amigo | Caminho de rede. Eu: `tailscale ping friend-pc`. Amigo: `tailscale ping jpst`. Se aparecer `via DERP`, esperar 1 min e repetir; se continuar DERP, seguir e marcar tudo como "via DERP". | As 2 linhas `pong …` |
| 0.5 | Eu e Amigo | Jogo: **Battlefield 6**, numa **cena fixa** (mesmo lugar em todas as rodadas). Modo de vídeo **tela cheia sem bordas (borderless)**, **não** tela cheia exclusiva (a captura pode sair preta). Abrir o overlay de desempenho da AMD (Adrenalin, **Ctrl+Shift+O**) para ver o fps do jogo. Anotar a **resolução do monitor** de quem compartilha (Configurações → Sistema → Tela): se for 4K, a captura é reduzida para 1080p antes do encode, o que muda o custo de CPU — o Claude registra isso na análise. | Resolução do monitor, resolução e preset do jogo, modo borderless confirmado |
| 0.6 | Eu e Amigo | Abrir o app, **Join** (nomes `JP` e `cri`). | — |

## A. Matriz com jogo — eu compartilho (essencial, ~20 min)

**A1 — base sem compartilhar (2 min).** Eu: jogo rodando na cena fixa, **sem**
share. Num PowerShell em `spikes\media-path`: `.\measure.ps1 -Label base`.
Anotar o fps do jogo (valor típico do overlay). Envia: fps do jogo + "A1 ok".

**Rodadas A2–A5**, nesta ordem:

| Rodada | fps | codec | rótulo do measure |
|---|---|---|---|
| A2 | 60 | H.264 | `h264-60` |
| A3 | 30 | H.264 | `h264-30` |
| A4 | 60 | AV1 | `av1-60` |
| A5 | 30 | AV1 | `av1-30` |

Passos de cada rodada:

| # | Quem | Faz | Copia/envia |
|---|---|---|---|
| 1 | Eu | **Share** → fps e codec da rodada, **motion**, sem áudio do sistema → *Choose screen…* → **tela inteira** (monitor do jogo). | — |
| 2 | Amigo | Confirma que está vendo a tela (log `subscribed screen_share from JP`). Fica assistindo até o fim. | — |
| 3 | Eu | Volta para o jogo na cena fixa. Aos ~15 s: `.\measure.ps1 -Label <rótulo>` (dura 2 min). | — |
| 4 | Eu e Amigo | **Só na A2 (checagem de keyframes; o S1 não fechou a causa):** aos ~30 s, Eu copia o bloco Stats (`sharer`) e o Amigo o dele (`viewer`). Leitura: comparar, entre esta cópia e a do passo 5 (@1:45), quanto subiu cada contador do sharer: `keyFramesEncoded` subindo junto com `pliCount` (e `nackCount`) → **H2** (pedidos por perda; confirma se o `packetsLost` do viewer do Amigo também subir); subindo junto com `qualityLimitationResolutionChanges` → **H3′ por adaptação** (`qualityLimitationDurations` mostra se foi `bandwidth` ou `cpu`). Nenhum dos dois subindo → encoder sozinho (como no S1). | `A2 @30s` sharer + viewer |
| 5 | Eu e Amigo | Aos ~1:45, sem pausar: Eu copia Stats (`sharer`) e o fps do jogo no overlay; Amigo copia Stats (`viewer`) e dá nota de qualidade (1–5 + comentário: borrado? travadas?). | `<rodada> @1:45` sharer + viewer + fps do jogo + nota |
| 6 | Eu | Quando o measure imprimir `wrote …measure-<rótulo>.csv`: **Stop**. | "Ax ok" (o Claude lê o CSV no host) |

Ao fim do bloco A, repetir o 0.4 (caminho de rede) e colar as linhas.

## B. Amigo compartilha jogo (se der tempo, ~10 min)

Mesmos passos do bloco A, papéis trocados, só duas rodadas:

| Rodada | fps | codec | comando do Amigo (PowerShell) |
|---|---|---|---|
| B1 | — (sem share) | — | `powershell -ExecutionPolicy Bypass -File "C:\Users\Pedro\Desktop\measure.ps1" -Label f-base` |
| B2 | 60 | H.264 | idem com `-Label f-h264-60` |
| B3 | 60 | AV1 | idem com `-Label f-av1-60` |

Amigo envia: os arquivos `measure-f-*.csv` da Área de Trabalho, o fps do jogo de
cada rodada e o bloco Stats (`sharer`) aos ~1:45. Eu envio o Stats (`viewer`) e a
nota de qualidade.

## C. Eco com caixa de som (Tarefa 5, passo 1, ~5 min)

| # | Quem | Faz | Copia/envia |
|---|---|---|---|
| C1 | Quem tem caixa de som | Tira o fone, volume normal. O outro fica de fone. | Quem está na caixa |
| C2 | Quem está de fone | Fala por 30 s, incluindo um trecho em que **os dois falam ao mesmo tempo**. | — |
| C3 | Quem está de fone | Responde: ouviu a própria voz voltando? **nenhum / fraco / claro**. Quem está na caixa: a voz dele cortou enquanto o outro falava junto? | As duas respostas |
| C4 | Ambos | Se o outro também tiver caixa de som, trocar os papéis e repetir C2–C3. | Idem |

## D. Picker e contentHint (passos 2 e 3, ~5 min)

| # | Quem | Faz | Copia/envia |
|---|---|---|---|
| D1 ✅ S2 | Eu | Abre o Bloco de Notas. **Share** → 30, H.264, detail → *Choose screen…* → aba/opção de **janela** → Bloco de Notas. | O que apareceu: seletor do sistema? aviso de permissão? A janela funcionou para o Amigo? |
| D2 | Eu | **Stop**. **Share** → 60, H.264, **detail**, tela inteira, jogo rodando 1 min. Aos ~1 min copia Stats (`sharer`). | `D2 detail` sharer (compara keyframes com a A2, que foi *motion*) |
| D3 | Amigo | Diz se viu diferença de nitidez/fluidez entre detail (D2) e motion (A2). | Comentário |

## E. Áudio do sistema + restrictOwnAudio (passo 4, ~5 min)

| # | Quem | Faz | Copia/envia |
|---|---|---|---|
**Atenção:** marcar "Include system audio" no app **não basta**. O seletor do
sistema tem a sua **própria opção de áudio, que vem desligada** — é preciso
**ligá-la** antes de confirmar. Sem isso o log mostra `audio=no` e não há áudio.

| # | Quem | Faz | Copia/envia |
|---|---|---|---|
| E1 ✅ 11-08 | Eu | **Stop**. **Share** → 30, H.264, detail, **marcar "Include system audio"** → tela inteira → **no seletor, ligar a opção de áudio**. Toca um vídeo com som (YouTube). | A linha do log `audio settings: restrictOwnAudio=…` |
| E2 ✅ 11-08 | Amigo | Fala enquanto o vídeo toca. | — |
| E3 ✅ 11-08 | Amigo | Ouve o som do vídeo? Ouve **a própria voz voltando** pelo share? | As duas respostas |
| E4 ✅ 11-08 | Eu | **Stop**. Repete com **janela** (ex.: navegador), "Include system audio" marcado e a opção de áudio do seletor ligada. | O seletor ofereceu áudio? O Amigo ouviu som? |

E1–E4 feitos em 2026-11-08 com os papéis trocados (o Amigo compartilhou, Eu ouvi
e falei). **Bloco E completo.** Correção do E4: a janela traz áudio, mas **do sistema
inteiro** (notificações, outros apps), menos o do nosso app — não só o da janela.

**E5 — teste do `windowAudio` (diagnóstico, ~5 min; só o Amigo, que compartilha, precisa do build de 2026-11-08 05:34 — o mesmo do 0.1b):**

| # | Quem | Faz | Copia/envia |
|---|---|---|---|
| E5a ✅ fechado 11-08 | Amigo | **Share** → 30, H.264, detail, marcar "Include system audio", **Window audio = window** → *Choose screen…* → **janela** (navegador com vídeo) → ligar a opção de áudio do seletor. | As linhas `share request: …`, `captured … audio=…`, `audio getSettings: …` |
| E5b ✅ fechado 11-08 | Amigo | Com o vídeo tocando, faz tocar uma **notificação do Discord** (ex.: pedir para alguém mandar mensagem). | — |
| E5c ✅ fechado 11-08 | Eu | Ouvi o som do vídeo? **Ouvi a notificação?** | As duas respostas |
| E5d ✅ fechado 11-08 | Amigo + Eu | **Stop**. Repete E5a–E5c com **Window audio = default (not sent)**. | Idem |

Leitura: com `window` o vídeo toca e a notificação **não** aparece, e com o padrão
ela aparece → o `windowAudio: 'window'` isola o som da janela (opção (c) do
roadmap funciona). Notificação nos dois casos → o `window` não está implementado
no Windows/WebView2 157 → ficam (a) e (b). Se com `window` o seletor não oferecer
áudio ou vier `audio=no`, anotar também. (Teste sozinho 2026-11-08: `window` isolou
o som da janela; o E5 confirma entre dois PCs.)
**E5 fechado (usuário, 2026-11-08):** entre dois PCs, o Amigo compartilhou um filme
em modo janela e as notificações não vazaram (relato do usuário, sem log). Se o
vazamento voltar, o usuário avisa e a gente investiga.

**E6 — áudio "raw" para música/filme (diagnóstico, ~5 min; mesmo build):**

| # | Quem | Faz | Copia/envia |
|---|---|---|---|
| E6a ✅ solo 11-08 | Amigo | **Share** → 30, H.264, detail, "Include system audio", Window audio = **window**, **Raw audio desmarcado** → janela com **música** tocando (de preferência com graves e estéreo bem marcado) → ligar o áudio no seletor. | Linhas `share request: …`, `audio getSettings: …`, `published screen audio … preset=…` |
| E6b ✅ solo 11-08 | Eu | Ouve ~30 s de fone. | Impressão: abafado? volume oscilando? cortes no silêncio? estéreo? |
| E6c ✅ solo 11-08 (raw melhor) | Amigo + Eu | **Stop**. Repete com **Raw audio marcado**, mesma música, mesmo trecho. | Idem + qual dos dois soou melhor |

Leitura: o raw deve vir com `echoCancellation`/`noiseSuppression`/`autoGainControl`
= false e `channelCount` 2 no `audio getSettings`. Se não vier, o pedido foi ignorado
e a comparação não vale. Se o raw soar melhor → Plano 3 usa raw para o áudio do share.

## F. Casos de Review Focus (passo 7, ~10 min)

| # | Quem | Faz | Esperado | Copia/envia |
|---|---|---|---|---|
| F1 ✅ S3 | Eu | Share da tela inteira; parar pela **barra do sistema** ("Parar de compartilhar"), não pelo botão Stop. | App volta a "joined"; Amigo não fica com a última imagem congelada. | Últimas linhas do log dos dois |
| F2 ✅ S3 | Eu | Share de **janela** (Bloco de Notas) e **fechar o Bloco de Notas**. | Igual ao F1. | Idem |
| F3 ✅ S3 | Eu | **Share** → *Choose screen…* → **Cancelar** no seletor. | Log `share cancelled`, botão Share volta a funcionar. | Linha do log |
| F4 ✅ solo 11-08 | Eu + Amigo | Eu compartilhando; Amigo **Leave** e **Join** de novo. | Amigo vê o share ao entrar (entrada atrasada). | Log do Amigo |
| F5 ✅ S3 | Eu + Claude + Amigo | Amigo **Leave**. Eu peço ao Claude "pare o token server". Amigo **Join** → deve dar erro claro. Eu peço "suba o token server". Amigo **Join** de novo **sem fechar o app**. | Erro legível (`join failed: …`); segunda tentativa conecta. | As duas linhas do log do Amigo |

## Fim

- Repetir 0.4 (caminho de rede) se ainda não foi feito depois do bloco A.
- Amigo manda: CSVs `measure-f-*.csv` (se fez o bloco B) e o log do app (caixa Log inteira).
- Eu mando: o log do app (caixa Log inteira).
- O Claude preenche os resultados e monta a tabela: rodada × CPU% × encoder% × fps do
  jogo (com e sem share) × fps do espectador × freezes × keyframes × nota.
