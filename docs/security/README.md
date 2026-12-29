# Segurança do Aquastats

> **Auditoria própria, não substitui um pentest independente.** Estes documentos descrevem o que o próprio projeto
> reviu e testou: código, configuração e testes automáticos.

| Documento | Conteúdo |
|---|---|
| [modelo-de-ameacas.md](modelo-de-ameacas.md) | Fluxo de dados, ativos, atores, pontos de entrada, ameaças e o que as trava |
| [rls.md](rls.md) | Roles da base, matriz de isolamento por tabela e papel, exceções, como é testado |
| [controlos.md](controlos.md) | Controlos em vigor e limites conhecidos |
| [auditoria-2026-10-17.md](auditoria-2026-10-17.md) | Auditoria de outubro (histórico) |

**Estado em 29/12/2026:**
- A produção corre na arquitetura descrita em [arquitetura.md](../arquitetura.md): Cloudflare Workers, Vercel e
  Neon.
- A auditoria de pré-lançamento de dezembro, antes do piloto de 04/01/2027, corrigiu o que encontrou em PRs com
  testes de regressão.
- Os detalhes de cada achado ficam fora do repositório público até a correção estar em produção.

**Histórico:** [`../release/fase-a-diagnostico.md`](../release/fase-a-diagnostico.md) tem a linha de base de
06/10/2026, e [`../release/fase-g-plano.md`](../release/fase-g-plano.md) o plano de outubro para a produção, já aplicado ou
ultrapassado pela passagem da API para a Vercel.

Relatar uma vulnerabilidade: ver [`SECURITY.md`](../../.github/SECURITY.md).
