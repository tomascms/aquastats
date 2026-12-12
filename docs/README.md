# Documentation

Most documents are in European Portuguese; the [root README](../README.md) is the English overview.

| I want to… | Read |
|---|---|
| Understand how the system is built | [arquitetura.md](arquitetura.md), [adr/](adr/) (decisions) |
| Know how the data is protected | [security/](security/README.md): RLS, controls, threat model |
| See the legal texts (GDPR, minors, retention) and the clubs' data processing agreement | [legal/](legal/dpa-clubes.md), pages `/privacidade` and `/termos` |
| See the coach logic and why each screen looks the way it does | [natacao/guia-do-treinador.md](natacao/guia-do-treinador.md), [natacao/benchmark-visualizacao.md](natacao/benchmark-visualizacao.md), [natacao/logica-treinador.md](natacao/logica-treinador.md), [natacao/indicadores.md](natacao/indicadores.md) |
| Understand the prediction model | [ml/README.md](ml/README.md) (model card), [ml/experiments.md](ml/experiments.md) (every attempt), raw outputs in [ml/results/](ml/results/) |
| Follow the model in production (`rede@1.0`) and its January 2027 pilot | [superpowers/specs/2026-12-07-modelo-rede-producao-design.md](superpowers/specs/2026-12-07-modelo-rede-producao-design.md) (design), [ml/piloto-rede-pre-registo.md](ml/piloto-rede-pre-registo.md) (pre-registration, approved 2026-12-12), [ml/rede-limites-gratis.md](ml/rede-limites-gratis.md) (free-tier limits), [ml/monitorizacao.md](ml/monitorizacao.md) |
| See how the synthetic demo data is generated | [natacao/gerador.md](natacao/gerador.md) |
| Operate, deploy, roll back, restore | [runbooks.md](runbooks.md) |
| Check performance and accessibility measurements | [release/desempenho.md](release/desempenho.md), [release/acessibilidade.md](release/acessibilidade.md) |
| Follow the v1.0 release history | [release/checklist.md](release/checklist.md), [release/fase-a-diagnostico.md](release/fase-a-diagnostico.md), [release/fase-g-plano.md](release/fase-g-plano.md) |
| Understand "tempos explicados" (why a rep, week or race came out as it did) | [natacao/tempos-explicados.md](natacao/tempos-explicados.md) |
| See what is in production and how to run it (closing summary) | [estado-final.md](estado-final.md) |
| See what comes next | [roadmap.md](roadmap.md) (plan and future improvements) |
| Read short portfolio summaries | [portfolio/](portfolio/) |
| See changes per version | [../CHANGELOG.md](../CHANGELOG.md) |

Screenshots live in [img/](img/) and always show a synthetic team, never real swimmers.
