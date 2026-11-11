# Requisitos não funcionais

Cada requisito aponta para o ficheiro que o prova.

| Id | Requisito | Alvo | Como se prova |
|---|---|---|---|
| RNF-1 | Desempenho da escrita de tempos | `PUT /times` p95 ≤ 300 ms | `apps/api/scripts/load_test.py` e `docs/release/desempenho.md` (medição manual) |
| RNF-2 | Modelo fora da thread da interface | O modelo corre sempre no Web Worker, nunca em linha | E2E "the model runs in the Web Worker" em `apps/web/e2e/coach.spec.ts`; não mede o bloqueio da thread |
| RNF-3 | Carregamento | LCP ≤ 2,5 s em 4G | Medição manual (Lighthouse), sem teste automático |
| RNF-4 | Acessibilidade | WCAG 2.2 AA; axe sem violações `label`, `duplicate-id`, `color-contrast` em `/entrar`, Hoje e matriz | `apps/web/e2e/a11y.spec.ts` |
| RNF-5 | Alvos tácteis | ≥ 24 px (WCAG 2.2 AA, 2.5.8) | Sem teste automático: a regra axe `target-size` não está ativa em `apps/web/e2e/a11y.spec.ts`; verificação manual |
| RNF-6 | Browsers | Safari iOS 17+, Chrome Android, Chrome/Edge/Firefox desktop recentes | E2E só em Chromium (Edge local); os restantes sem teste automático |
| RNF-7 | Disponibilidade | SLO 99 % (RPO 24 h, RTO 4 h) | `docs/runbooks.md`, secção "Objetivos"; monitorização UptimeRobot |
| RNF-8 | RGPD | Consentimento de saúde, data desconhecida, retenção, violações | RG-1: `test_from_13_health_needs_its_own_consent`, `test_adult_health_consent_is_explicit_and_revocable`; RG-2: `test_unknown_birth_date_blocks_health_data`; RG-4: `test_retention_warns_then_deletes_after_30_days`; em `apps/api/tests/test_privacy.py` e `apps/api/tests/postgres/test_privacy_flows.py`. RG-5: processo em `docs/runbooks.md` (Incidentes), sem teste |
| RNF-9 | Isolamento entre equipas | Nenhum acesso entre equipas (RLS) | `apps/api/tests/postgres/test_rls_matrix.py`, `apps/api/tests/postgres/test_routes_isolation.py` |
| RNF-10 | Previsão v1 inalterada | Golden congelado | `apps/web/src/lib/ml/v1.test.ts` |

## Em aberto

Violações axe fora de `label`, `duplicate-id` e `color-contrast` não são cobertas pelo teste; ficam por avaliar.
