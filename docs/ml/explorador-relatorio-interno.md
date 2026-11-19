# Explorador de erros do v3: relatório interno (Task 14)

**Dados sintéticos do gerador 6.0.** Nenhum número deste relatório vem de atletas reais. Os efeitos selados foram plantados por um módulo isolado sobre `gerador6.generate(efeitos=None)` (pré-registo v3, Adenda A3 (i)–(ii)).

Este relatório é interno. Não tem perguntas ao treinador, e os padrões sem explicação ficam só aqui (plano v3, Task 14).

## Avaliação selada (dev5, 5101–5115)

- **Corrida.** Uma só, a 2026-11-19 (de 11:57:21Z a 13:15:21Z, 4680 s, 15 sementes), com `ml/scripts/avaliar_explorador_selado.py --sha-modulo e230ca9e…`. Registo em `docs/ml/runs.jsonl`: linha 95 (`inicio`) e linha 97 (`feito`), `kind: "explorador-selado"`. A linha 96 é o registo da própria ponte v1.0.1 sobre `.local/ml/g6-selado/max-dn` (só metadados: sementes, argumentos e preditores).
- **Código congelado** em `214d2e6`:
  - `explorer.py` `4662d44538df…`;
  - `explorer_eval.py` `03208460d53e…`;
  - script selado `01e3bacb0481…`.
- **Cadeia:** gerador 6.0 + plantação selada, ponte v1.0.1 (`max-dn`), v3.0 com a entrada do site (Adenda A2), explorador.
- **Saída do script.** Só agregados (A3 (ix)). O script não escreve nomes, tamanhos, atletas nem resultados por efeito, e o construtor nunca viu a lista selada nem o módulo.

### Métricas, tal como saíram, contra os mínimos pré-registados (§6, A3 (ix))

| medida | valor | mínimo pré-registado | cumpre |
|---|---|---|---|
| sensibilidade global (literal; denominador com os não plantáveis) | 0,0 (nSelados = 8) | ≥ 60 % | não |
| por tipo (tipos com ≥ 2 efeitos: 3) | não | todos com ≥ 1 acerto | não |
| FDR = falsas / (falsas + verdadeiras) | 1,0 (160 / (160 + 0)) | ≤ 10 % | não |
| falsas em nulos | 0,256 (nPares = 3146) | ≤ 5 % com n ≥ 1000 | não |

Medidas só informativas, que não entram no veredicto:
- não plantáveis: 4;
- sensibilidade sem os não plantáveis: 0,0;
- fração de pares (efeito × semente) com acerto: 0,0;
- descobertas por classe nas 15 sementes: 0 verdadeiras, 160 falsas e 67 conhecidas.

**Veredicto por mínimo:** sensibilidade não, por tipo não, FDR não, falsas em nulos não. O explorador não cumpre nenhum dos quatro mínimos.

Pela decisão 5 do controlador, um explorador fraco não bloqueia nada. Os números ficam como saíram, sem reinterpretação.

## Padrões sem explicação

- **Avaliação selada.** Por desenho (A3 (ix)), não há detalhe por padrão. Só há as contagens acima.
- **Desenvolvimento.** Os padrões abaixo vêm da corrida dev 4 (tune5, 5001–5005) na **base sem plantação**: são estrutura que o explorador encontra nos resíduos do v3.0 sem nenhum efeito plantado. São informativos e não são descobertas validadas.
  - Estados nas 5 sementes: 234 hipóteses, 67 descobertas e 5 vieses de atleta sem explicação (`sem_explicacao`).
  - Descobertas classificadas falsas (sem efeito do gerador que lhes corresponda sob R19):
    - `descanso` no âmbito atleta: 13;
    - `posicao` no âmbito atleta: 13;
    - `dias_desde_prova` no âmbito atleta: 5;
    - `descanso` no âmbito equipa: 5;
    - `descanso×posicao` no âmbito equipa: 2;
    - `fase` no âmbito sessão: 2;
    - `treino_anterior` no âmbito atleta: 2;
    - `dia_semana` e `turno` no âmbito atleta: 1 cada;
    - `dias_desde_prova×fase` no âmbito equipa: 1.
  - Descobertas conhecidas (correspondem a um termo do gerador): 8 em `descanso`, 8 em `ginasio_antes`, 2 em `posicao` e 2 em `turno`, todas no âmbito atleta.
- **Leitura descritiva.** A estrutura mais frequente sem correspondência está em `descanso` e `posicao`. O sinal do resíduo do v3.0 nessas variáveis não coincide com o termo e26 do gerador (por exemplo, `descanso` 0–7,5 sai negativo na equipa, e o e26 é positivo). Fica registado como padrão por explicar. Não há perguntas ao treinador.
