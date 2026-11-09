# Requisitos não funcionais

Cada requisito aponta para o ficheiro que o prova.

| Id | Requisito | Alvo | Como se prova |
|---|---|---|---|
| RNF-1 | Desempenho da escrita de tempos | `PUT /times` p95 ≤ 300 ms | `apps/api/scripts/load_test.py` e `docs/release/desempenho.md` (medição manual) |
| RNF-2 | Matriz de tempos sem bloquear a thread | Escrita sem congelar a interface | E2E em `apps/web/e2e/coach.spec.ts` (T11) |
| RNF-3 | Carregamento | LCP ≤ 2,5 s em 4G | Medição manual (Lighthouse), sem teste automático |
| RNF-4 | Acessibilidade | WCAG 2.2 AA; axe sem violações `label`, `duplicate-id`, `color-contrast` em `/entrar`, Hoje e matriz | `apps/web/e2e/a11y.spec.ts` |
| RNF-5 | Alvos tácteis | ≥ 24 px | Regras em `apps/web/src/app/globals.css` (T7) |
| RNF-6 | Browsers | Safari iOS 17+, Chrome Android, Chrome/Edge/Firefox desktop recentes | E2E só em Chromium (Edge local); os restantes sem teste automático |
| RNF-7 | Disponibilidade | SLO 99 % | `docs/runbooks.md` (Objetivos), monitorização UptimeRobot |
| RNF-8 | RGPD | Consentimento de saúde, retenção, direitos (RG-1/2/4/5) | `apps/api/tests/test_privacy.py`, `apps/api/tests/postgres/test_privacy_flows.py` (T20) |
| RNF-9 | Isolamento entre equipas | Nenhum acesso entre equipas (RLS) | `apps/api/tests/postgres/test_rls_matrix.py`, `apps/api/tests/postgres/test_routes_isolation.py` |
| RNF-10 | Previsão v1 inalterada | Golden congelado | `apps/web/src/lib/ml/v1.test.ts` |

## Em aberto

Violações axe fora de `label`, `duplicate-id` e `color-contrast` não são cobertas pelo teste; ficam por avaliar.
