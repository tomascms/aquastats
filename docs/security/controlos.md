# Controlos e limites

Revisto a 29/12/2026, na auditoria de pré-lançamento. Legenda:
- ✅ em vigor (no `main`, coberto por testes);
- 🔎 verificado também em produção, de forma passiva (18/12/2026);
- ⏳ por decidir ou por fazer.

## Autenticação e sessões

| Controlo | Estado |
|---|---|
| Passwords com argon2id (t=3, m=64 MiB, p=2). Verificação fictícia quando a conta não existe, para o tempo ser constante | ✅ |
| Passwords novas com 12 a 128 caracteres, letras e números, e fora de uma lista de passwords comuns (inclui as PT) | ✅ |
| Mensagem única em qualquer falha de login. O registo e o "esqueci-me" respondem igual com ou sem conta, e o dono da conta é avisado por email | ✅ |
| Bloqueio temporário depois de falhas repetidas. Cloudflare Turnstile no login e no registo, verificado na borda | ✅ 🔎 |
| Access token HMAC-SHA256 de 15 min, invalidado no logout e na mudança ou reposição da password (`token_version`). Refresh rotativo com deteção de reutilização, que revoga a família | ✅ |
| Cookies `HttpOnly`, `Secure`, `SameSite=Lax` | ✅ |
| Eliminar a conta exige "ELIMINAR" e a password, ou um login recente (menos de 5 min) | ✅ |
| Links assinados com validade: confirmação, reposição, aprovação de treinador e autorização parental | ✅ |
| Menores de 13: dados de saúde só com autorização parental, por link assinado (7 dias), revogável | ✅ |
| Contas inativas há 3 anos apagadas, com aviso 30 dias antes (cron diário do `aquastats-ai`, com `x-cron-key`) | ✅ |

## Pedidos

| Controlo | Estado |
|---|---|
| CSRF: Origin/Referer verificados em todas as mutações | ✅ |
| CORS só para `aquastats.net` em produção | ✅ |
| Corpo até 1 MB. Ficheiros de provas e de FC até 15 MB: acima de 4,5 MB passam pelo Vercel Blob privado, e a API só lê URLs desse armazenamento | ✅ |
| Validação Pydantic com `extra=forbid` nos endpoints críticos | ✅ |
| As escritas levam `Idempotency-Key`: um pedido repetido devolve a mesma resposta, sem duplicar | ✅ |
| Origem da API na Vercel só para o Worker (`x-edge-auth`): pedidos diretos, mesmo com o cabeçalho forjado, dão 403 | ✅ 🔎 |
| Rate limit na borda da Cloudflare e na API (memória por instância) | ✅ |
| Limites por pessoa, por equipa e por dia ao que os planos grátis racionam (emails, leituras de IA, importações), contados na base de dados: uma conta não gasta o dia de todos | ✅ |
| SSRF nos resultados em direto: só HTTPS na porta 443; IPs privados, loopback e link-local recusados; ligação ao IP verificado; sem redirects; prazo total e tamanho máximo por sincronização | ✅ |
| Leitores de ficheiros: limites de tamanho e de páginas, Lenex com `defusedxml`, regex testadas contra retrocesso exponencial | ✅ |
| Leitor de IA: só grava o que está impresso na linha do PDF (nome, prova, tempo) | ✅ |
| `next=` sem `//`, `://`, `\` nem caracteres de controlo. `X-Request-Id` do cliente só se for um token simples | ✅ |

## Cabeçalhos

**API:**
- `X-Content-Type-Options`, `X-Frame-Options DENY`, `Referrer-Policy` e `Permissions-Policy`;
- COOP, CORP e COEP;
- `Cache-Control: no-store`;
- HSTS de 2 anos com `preload` ✅.

**Site:**
- os mesmos cabeçalhos ✅ 🔎;
- CSP com `frame-ancestors 'none'`, `object-src 'none'`, `base-uri 'self'` e `form-action 'self'`;
- `script-src` com um nonce novo por pedido e `'strict-dynamic'`, sem `unsafe-inline` nos scripts (os estilos inline
  continuam permitidos) ✅ 🔎.

**HSTS do domínio:** é a Cloudflare que o envia, com 180 dias, `includeSubDomains` e sem `preload`. Passar a 2 anos
com `preload` é uma decisão do dono ⏳.

## Base de dados

- RLS: ver [rls.md](rls.md). A role `aquastats_api` não tem BYPASSRLS; `aquastats_auth` serve só os fluxos de
  autenticação. A API recusa arrancar em produção com roles que contornem a RLS ✅.
- `statement_timeout` de 30 s, transações paradas cortadas aos 60 s, SSL obrigatório ✅. As leituras de IA mantêm
  a ligação viva enquanto esperam.
- Migrações versionadas, ensaiadas numa branch Neon antes da produção ✅.
- Recuperação: PITR da Neon. A branch diária de backup está pronta no código mas depende de um passo do dono
  ([runbook](../runbooks.md#branch-diária-de-backup--passo-do-dono-não-executado)) ⏳.

## Segredos

| Controlo | Estado |
|---|---|
| gitleaks em todo o histórico, em cada CI e antes de cada publicação no espelho público | ✅ |
| `.env*` ignorados pelo git | ✅ |
| Segredos só nas variáveis cifradas da Vercel e nos segredos dos Workers. Rotação de cada um no [runbook](../runbooks.md#rotação-de-segredos) | ✅ |
| A API não arranca em produção sem `SESSION_SECRET` e `EDGE_AUTH_TOKEN` com pelo menos 32 caracteres | ✅ |

## Dependências e CI

- `pip-audit` e `npm audit --omit=dev` bloqueiam o CI. Uma exceção só entra com a justificação escrita no próprio
  `ci.yml` ✅.
- Dependabot agrupado. Actions fixadas por SHA. Lockfiles ✅.
- CodeQL e *dependency review* exigem GitHub Advanced Security num repositório privado, que é pago ⏳.

## Limites conhecidos (resumo honesto)

1. Não houve um pentest independente. Não há monitorização de segurança dedicada nem alertas automáticos (custo
   0 €); a vigilância é manual, pelos logs.
2. A RLS protege contra bugs da app. Uma injeção de SQL nos fluxos de autenticação (`aquastats_auth`) continuaria
   grave.
3. O endpoint do Neon está acessível da internet, sem *allowlist*: a Vercel Hobby não tem IP de saída fixo.
4. O rate limit por minuto é aproximado (por instância e por *colo*). Os limites por dia são exatos: contam-se na base
   de dados.
5. A CSP permite estilos inline; os scripts não.
6. As dependências Python não são instaladas com verificação de hashes.
