# Datasheet do gerador sintético (4.0)

Formato de Gebru et al. (2021), *Datasheets for Datasets*. Gerador: `apps/web/src/lib/ml/synthetic.ts`
(`GENERATOR_VERSION = "4.0"`). Especificação: `docs/natacao/gerador.md`. Cada corrida do harness com `--save` acrescenta
uma linha a `docs/ml/runs.jsonl` com o commit, o SHA-256 do gerador, as sementes e a versão de Node.

## 1. Motivação

- **Para quê**: validar métodos de previsão de tempos de natação sem dados reais suficientes (base de produção com
  poucos tempos). Nunca treina nem é misturado com dados reais: todos os ids começam por `syn-` e o conjunto traz
  `kind: "synthetic"`.
- **Quem o criou e com que fim**: o projeto Aquastats, para o harness de ML local (`docs/ml/harness.md`). Não entra no CI.

## 2. Composição

- Cada instância é uma equipa: atletas (data de nascimento, sexo, grupo, estilo principal), treinos com séries e reps,
  tempos de rep, bem-estar (sono, ginásio, recuperação) e tempos de prova. Só campos que os formulários do site pedem.
- Cenários base `arranque`, `esparso`, `tipico`, `denso`; regimes `multiano`, `regresso-*`. Variantes por nível de dados
  (`completos`, `em-falta`), metros (`baixo`, `base`, `alto`) e contexto (`nenhum`, `basico`, `carga`, `bem-estar`).
- Sem dados pessoais: nomes e datas são gerados.

## 3. Processo de recolha (geração)

Determinístico dado (cenário, variante, semente), via `createRng`. Origem de cada parâmetro:

| Parâmetro (`synthetic.ts`) | Fonte |
|---|---|
| `LEVELS`, `LEVEL_POINTS`, `LEVEL_AGE` | `docs/natacao/referencias.md` §1.6 (tabela para o gerador); ver `docs/natacao/gerador.md` |
| `LCM_FREE_BASE` (recordes mundiais 2026) | `docs/natacao/referencias.md` §1.1 |
| `PEAK_GAIN` = 2,5 % (taper + fato) | `docs/natacao/gerador.md` (Atleta); intervalo 0,5–1,5 % do fato: pressuposto, `docs/auditoria/pesquisa.md` |
| `KEY_EVENT` (100/200/400 m por especialidade) | `docs/natacao/gerador.md` (Atleta) |
| Lei de potência por troços (≤ 100 m, > 100 m), velocidade crítica | `docs/natacao/gerador.md`; forma funcional: pressuposto |
| Reserva anaeróbia W′ e recuperação (8–50 m, 30–240 s) | `docs/natacao/gerador.md` (v3); valores: pressuposto |
| Fitness–fadiga–"sensação de água" (impulso-resposta), memória muscular | `docs/natacao/gerador.md` (Época e treino); constantes: pressuposto |
| Choque diário AR(1), choque de sessão | pressuposto |
| Ruído Student-t (4–6 gl), erro de cronometragem, 4 tipos de erro de digitação | pressuposto (`docs/ml/experiments.md` §2.6) |
| Pausas (Natal, Páscoa, agosto), regresso progressivo, lesões e doenças | `docs/natacao/gerador.md` (Época e treino) |
| Dados em falta informativos (séries de ritmo cronometradas mais que as aeróbias) | `docs/natacao/gerador.md`; taxas: pressuposto |
| Efeitos de contexto (ginásio, sono, hora) com sinal e atraso individuais; ~1 em 5 atleta atípico | pressuposto |
| Progressão por idade (curva saturante por sexo) | `docs/natacao/gerador.md`; `docs/auditoria/pesquisa.md` |
| `SESSION_LOAD`, calendário `A_WEEKS`/`B_WEEKS` | calibrado no próprio gerador (pressuposto) |

## 4. Usos

- **Apropriados**: comparar previsores sob as regras do protocolo (`docs/ml/protocolo.md`), testes de propriedades e de
  fuga, estudos de sensibilidade.
- **Não apropriados**: estimar o MAPE que o treinador verá; ajustar o modelo de produção a parâmetros do gerador;
  qualquer decisão com sementes gastas.

## 5. Limitações

- Todos os efeitos são o que o autor do gerador pensou; dados reais podem ter outras estruturas.
- Valores marcados "pressuposto" não têm fonte externa.
- Sementes gastas (recusadas por código em `src/lib/ml/runs.ts`): 2001–2015 (fadiga), 4001–4015 (confirmação v1),
  6201–6215 (confirmação da ronda 4). Reproduzi-las exige `--spent-ok "<motivo>"` e não decide nada.

## 6. Goodhart

O modelo foi desenhado a olhar para este gerador; onde partilham a forma, o ganho medido é um limite superior optimista.
Tabela hipótese a hipótese em `docs/ml/experiments.md` §2.6.

## 7. Manutenção

Mudar `synthetic.ts` muda o SHA-256 em `runs.jsonl` e exige subir `GENERATOR_VERSION`; os resultados antigos ficam
atribuídos à versão com que foram gerados.
