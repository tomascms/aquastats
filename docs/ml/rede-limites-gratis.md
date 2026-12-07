# Modelo da rede — limites gratuitos verificados

Data da verificação: 2026-12-07. Orçamento 0 €.

| Limite | Medido / documentado | Limite do plano | Resultado |
|---|---|---|---|
| Pacote Python da API (Vercel, Linux) | 322 MB | 500 MB (descomprimido) | passa |
| Crons nos Workers (Cloudflare Free) | 3 atuais + 1 novo = 4 | 5 | passa |
| Duração máxima da função (Vercel Hobby) | 300 s | precisa de 300 s | passa (no limite) |
| libgomp no runtime da Vercel (lightgbm precisa de `libgomp.so.1`) | não vem no wheel; presença no runtime não confirmada | tem de existir | **NÃO CONFIRMADO — parar, decisão do dono** |

**Regra de paragem:** se algum limite falhar ou não estiver confirmado, parar e avisar o dono; não passar a plano pago nem contornar. Estado atual: a porta NÃO está aberta, por causa do libgomp (os três limites numéricos passam).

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

## 2. Crons (Cloudflare Workers Free)

Comando: procurar `wrangler.*` fora de `node_modules` e ler `triggers.crons`.

- `apps/ai-worker/wrangler.jsonc`: 3 (`*/5 * * * *`, `0 2 * * *`, `0 3 * * *`).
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

- O `apps/api/vercel.json` atual não define `functions`; o valor por omissão (300 s) já é o máximo. Confirmar o ficheiro de entrada real na tarefa que mexer nisto.
- O orçamento efetivo do treino tem de ficar abaixo de 300 s (incluindo arranque, leitura de dados e escrita); não há margem acima, porque 300 s é o máximo do Hobby.
