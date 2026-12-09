# Modelo da rede — limites gratuitos verificados

Data da verificação: 2026-12-07 (libgomp e treino: 2026-12-08). Orçamento 0 €.

| Limite | Medido / documentado | Limite do plano | Resultado |
|---|---|---|---|
| Pacote Python da API (Vercel, Linux) | 322 MB (`du` local); 238 MB no deploy de preview | 500 MB (descomprimido) | passa |
| Crons nos Workers (Cloudflare Free) | 3 atuais + 1 novo = 4 | 5 | passa |
| Duração máxima da função (Vercel Hobby) | 300 s | precisa de 300 s | passa (no limite) |
| libgomp no runtime da Vercel (lightgbm precisa de `libgomp.so.1`) | presente no deploy de preview (2026-12-08): glibc 2.34; 50 árvores em 2000×34 em 0,38 s | tem de existir | passa (confirmado) |
| Treino noturno (secção 4) | 120 000 linhas: 11 s, pico 0,42 GB; 240 000: 26 s, 0,73 GB (este PC) | < 300 s e < 2 GB (paragem local: > 150 s) | passa |
| CPU ativa por mês (Vercel Hobby) | o treino gasta por noite os `seconds` da resposta do cron (logs do `aquastats-ai`: `job /api/v1/auth/internal/rede-train: 200 {...}`), cerca de 30 × isso por mês, mais os pedidos normais da API | valor do plano não está no repositório: **confirmar no painel da Vercel** (*Usage* do projeto `aquastats-api`) | a confirmar |

**Regra de paragem:** se algum limite falhar ou não estiver confirmado, parar e avisar o dono; não passar a plano pago nem contornar. Estado atual: a porta está aberta (todos os limites passam; libgomp confirmado pelo dono num deploy de preview em 2026-12-08).

Fontes dos limites (lidas em 2026-12-07): 500 MB descomprimidos para Python — https://vercel.com/docs/functions/limitations (secção "Bundle size limits"); 5 Cron Triggers por conta no Workers Free — https://developers.cloudflare.com/workers/platform/limits/ ; 300 s no Hobby — secção 3 abaixo.

## 1. Pacote Python

Comando (diretório temporário novo, fora do repo, apagado no fim):

```
python -m pip install --target <tmp> --platform manylinux_2_28_x86_64 --platform manylinux2014_x86_64 \
  --platform manylinux_2_17_x86_64 --platform manylinux_2_27_x86_64 --only-binary=:all: \
  --python-version 3.12 --implementation cp -r apps/api/requirements.txt lightgbm==4.7.0 numpy
du -sh <tmp>
```

- Rodas Linux (manylinux) de todos os pacotes de `apps/api/requirements.txt` existiram; nenhum ficou de fora.
- `du -sh` = 322 MB (limite 500 MB). Maiores: scipy 109 MB (+30 MB scipy.libs, dependência do lightgbm), numpy 42 MB (+23 MB numpy.libs), sqlalchemy 28 MB, lightgbm 9,8 MB.
- Folga: cerca de 178 MB.
- Nota: só `manylinux_2_28` serve o lightgbm 4.7.0 (com só `manylinux2014` o pip só vê a 3.3.5).

### ATENÇÃO — libgomp NÃO vem no wheel

O pressuposto do plano ("o wheel traz o OpenMP") é falso para o lightgbm 4.7.0 Linux:

- `lightgbm.libs/` **não existe**; `find` por `*gomp*` não devolve nada.
- `lib_lightgbm.so` lista `libgomp.so.1` como dependência (`strings`), sem a incluir.
- Logo, em runtime depende de a imagem da Vercel ter `libgomp.so.1`. Não confirmado; não foi encontrada fonte oficial. Se faltar, `import lightgbm` falha ao carregar a biblioteca.
- Só se resolve com um teste real (deploy de preview que importe lightgbm) ou outra via. Decisão do dono; nada foi tentado como contorno.
- **Resolvido em 2026-12-08:** o deploy de preview do dono carregou o lightgbm 4.7.0 no runtime da Vercel
  (`libgomp.so.1` presente, glibc 2.34; 50 árvores em 2000×34 em 0,38 s; pacote de 238 MB em 500 MB).

## 2. Crons (Cloudflare Workers Free)

Comando: procurar `wrangler.*` fora de `node_modules` e ler `triggers.crons`.

- `apps/ai-worker/wrangler.jsonc`: 3 (`*/5 * * * *`, `0 2 * * *`, `0 3 * * *`); 4 desde a Tarefa 8 (`30 3 * * *`, treino da rede).
- `apps/web/wrangler.jsonc`: 0.
- Não há outros `wrangler.*` no repo.
- Total 3; com o novo cron do modelo da rede = 4 (limite do plano Free: 5). Outros Workers da conta fora do repo não foram verificados (sem acesso).

## 3. Duração máxima na Vercel Hobby

Fonte: https://vercel.com/docs/functions/configuring-functions/duration (última atualização indicada: 2026-08-24; lida em 2026-12-07).

- Hobby: omissão 300 s, máximo 300 s (com Fluid compute, ativo por omissão).
- Para apps Python (FastAPI) a função é única; configura-se em `vercel.json` com a chave `functions` no ficheiro de entrada (exemplo da doc: `app/main.py`):

```json
{ "functions": { "<ficheiro de entrada>": { "maxDuration": 300 } } }
```

- O ficheiro de entrada é `apps/api/index.py` (a Vercel procura nele a instância `app`). O `apps/api/vercel.json`
  continua sem `functions`: vale o valor por omissão (300 s). A Tarefa 8 chegou a escrever
  `"functions": { "index.py": { "maxDuration": 300 } }` e tirou-o (decisão 25). Era igual ao valor por omissão, o
  padrão nunca foi verificado numa build, e um padrão errado parte o deploy de produção.
- O orçamento efetivo do treino tem de ficar abaixo de 300 s (incluindo arranque, leitura de dados e escrita); não há margem acima, porque 300 s é o máximo do Hobby.

## 4. Treino noturno (Tarefa 8)

Medido em 2026-12-08 neste PC (AMD Ryzen 9 7900X3D, Windows, Python 3.12, lightgbm 4.7.0, numpy 1.26), um processo
novo por cenário. Corre `rede_train.run` inteiro com a base de dados simulada: conversão das linhas (como `load`),
`train_rede` (origem móvel em blocos de 28 dias + modelo final, 200 árvores, 1 thread) e o JSON das correções para o
`UPDATE`. Linhas sintéticas: 4 clubes, 34 colunas normais com 5 % `NaN`, saúde em falta em 40 % das linhas,
precisão 1/10/100 em 60/20/20 %. Pico RSS = `PeakWorkingSetSize` do processo (inclui as linhas em memória, como as
que o driver da base devolve); `tracemalloc` = pico das alocações Python durante `run` (corrida à parte, mais lenta).

| Cenário | `run` | dos quais `train_rede` | Pico RSS | Pico `tracemalloc` | Modelo (JSON) | Correções (JSON) |
|---|---|---|---|---|---|---|
| 120 000 linhas, 90 dias (32 atletas × 90 dias × ~60 reps/dia de treino) | 10,9 s | 9,6 s | 423 MB | 213 MB | 1,04 MB | 19,9 MB |
| 240 000 linhas, 180 dias (o dobro, mais blocos: o pior caso) | 26,5 s | 23,7 s | 734 MB | 409 MB | 1,04 MB | 42,6 MB |
| 240 000 linhas, 90 dias | 19,1 s | 16,6 s | 735 MB | — | 1,04 MB | 39,2 MB |

- Regra de paragem (≥ 300 s ou ≥ 2 GB; e, por margem para um vCPU da Vercel mais lento, > 150 s neste PC): **passa**.
  Mesmo 5× mais lento na Vercel, 240 000 linhas ficam em ~130 s.
- Não medido (sem base de dados local): ler as linhas da Neon e escrever as correções. O `UPDATE` vai em lotes de
  20 000 (cada um dentro do `statement_timeout` de 30 s) e só reescreve as linhas cuja correção mudou.
- O modelo tem tamanho fixo (200 árvores × 15 folhas ≈ 1 MB), longe do limite de 3 MB que o job impõe (a resposta da
  Vercel tem máximo de 4,5 MB).
- A acompanhar (estimativas, não medidas): a leitura noturna de todas as linhas sai da Neon (~0,5 KB por linha em
  texto: ~60 MB por noite com 120 000 linhas, ~1,9 GB por mês; o dobro com 240 000) e conta para a transferência de
  rede do plano grátis da Neon; a tabela ocupa ~0,5 KB por linha (~60 MB com 120 000, mais índices).
