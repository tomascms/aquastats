# Modelo de ameaças

Revisto a 29/12/2026, na auditoria de pré-lançamento, antes do piloto de 04/01/2027. Substitui a versão de
outubro, que ainda descrevia o Cloud Run.

Método: STRIDE sobre o fluxo real de dados, com os riscos próprios das APIs (OWASP API Top 10 2023) e dos
leitores de IA (OWASP Top 10 para LLM 2025).

## Fluxo de dados e fronteiras de confiança

```mermaid
flowchart LR
  subgraph Aparelhos
    T["Telemóvel ou browser<br/>treinador · atleta · responsável"]
  end
  subgraph Cloudflare
    W["Worker aquastats-web (Next.js)<br/>CSP · Turnstile · rate limit · proxy /api/v1"]
    AI["Worker aquastats-ai<br/>Workers AI · crons"]
  end
  subgraph Vercel["Vercel (fra1)"]
    A["API aquastats-api (FastAPI)"]
    B[("Blob privado<br/>uploads acima de 4,5 MB")]
  end
  subgraph Neon["Neon (UE)"]
    D[("Postgres 18 com RLS")]
  end
  subgraph Terceiros
    G["Google: entrada · Gemini"]
    P["Polar"]
    R["Resend (email)"]
    L["Sites de resultados em direto"]
  end
  T -- "HTTPS · cookies HttpOnly" --> W
  W -- "x-edge-auth" --> A
  W -- "ficheiros grandes" --> B
  A -- "lê e apaga" --> B
  A -- "TLS · aquastats_api / aquastats_auth" --> D
  A -- "linhas candidatas dos PDFs · chave" --> AI
  AI -- "crons · x-cron-key + x-edge-auth" --> A
  A -- "regulamentos" --> G
  T -- "OAuth" --> G
  A -- "OAuth · treinos" --> P
  A -- "SMTP" --> R
  A -- "GET HTTPS ao IP verificado" --> L
```

Há cinco fronteiras de confiança:

- entre a internet e a borda da Cloudflare;
- entre a borda e a origem da API: um segredo partilhado (`x-edge-auth`), sem o qual a origem responde 403;
- entre a API e a base de dados: credenciais por role e TLS;
- entre a API e cada fornecedor;
- dentro da base, entre equipas e papéis: a RLS.

## Ativos

| Ativo | Porque importa |
|---|---|
| Dados de atletas: nome, nascimento, tempos, provas, objetivos, bem-estar, frequência cardíaca | Dados pessoais, muitas vezes de **menores**. Bem-estar e FC são dados de saúde |
| Contas e sessões: passwords argon2, refresh tokens, contas Google e Polar | Controlar a conta de um treinador dá acesso a toda a equipa |
| Segredos: `SESSION_SECRET`, `EDGE_AUTH_TOKEN`, `CRON_SECRET`, chaves de IA, Polar e Resend, token do Blob, credenciais da base | Permitem forjar sessões, contornar a borda, ler a base ou gastar quotas |
| Ficheiros estacionados no Blob: PDFs de provas com nomes de menores, ficheiros FIT com FC | Dados pessoais fora da base, apagados depois de lidos |
| Modelo partilhado e linhas da rede (`ml_rede_rows`, `ml_rede_models`) | Fazem as previsões de todos os clubes. O que é servido não pode identificar atletas: nenhuma folha com menos de 3, idades em anos inteiros, bem-estar só de quem o autorizou (`users.model_health_at`). Os dados maus de um clube têm peso limitado (`rede_train.MAX_RESIDUAL`) |
| Ledger de previsões | Avaliação do piloto: só se acrescenta, mas sai com a conta |
| Disponibilidade da cronometragem | Usada à beira da piscina, em tempo real, muitas vezes sem rede |

## Atores

- Anónimo na internet.
- Atleta curioso sobre as colegas.
- Treinador de outra equipa.
- Conta comprometida.
- Clube malicioso que participa no modelo partilhado.
- Organizador ou servidor de resultados hostil.
- PDF com instruções escondidas para a IA.
- Dependência comprometida.
- Quem tenha uma cópia de um segredo.

## Pontos de entrada

- `aquastats.net`: o Worker e o proxy `/api/v1/*`.
- A origem da API na Vercel, que só aceita pedidos com o segredo da borda.
- O `aquastats-ai` em `workers.dev`, com chave partilhada.
- O endpoint do Neon, sem *allowlist* de IP (ver os limites em [controlos.md](controlos.md)).
- Os callbacks OAuth da Google e da Polar.
- Os uploads: PDF, Lenex e FIT.
- Os links de resultados em direto colados pelo treinador.
- As linhas enviadas para o modelo partilhado.
- O repositório público e o CI.

## Ameaças e o que as trava

| # | Ameaça (STRIDE) | Controlos | Risco residual |
|---|---|---|---|
| T1 | Dados de outra equipa por bug na app (I) | RLS forçada em todas as tabelas. A role da API não tem BYPASSRLS e a API não arranca em produção com uma role que contorne a RLS. Testes de isolamento por tabela, rota e papel contra Postgres real, no CI | Baixo |
| T2 | Injeção de SQL que desliga o isolamento (E) | ORM parametrizado, sem SQL dinâmico com dados do utilizador. Só a role de autenticação pode contornar a RLS; a da API não, mesmo com a flag | Uma injeção nos fluxos de autenticação continuaria grave |
| T3 | Tomada de conta, enumeração ou força bruta (S/I) | argon2id. Mensagem única nas falhas, também no registo e na reposição. Bloqueio temporário e Turnstile. Tokens curtos, invalidados no logout e na mudança de password. Refresh rotativo com deteção de reutilização | O bloqueio pode ser usado para incomodar um treinador; o Turnstile trava a automação |
| T4 | Contornar a borda e falsificar o IP (S) | A origem exige o segredo da borda: 403 a pedidos diretos, verificado em produção. O IP do cliente só é aceite vindo do Worker | — |
| T5 | Negação de serviço ou das quotas grátis (D) | Rate limit na borda e na API. Limites de corpo, de páginas e de ficheiros por sincronização. Prazo total nos downloads e nas leituras de IA. Snapshot comprimido e por janela | Um abuso autenticado ainda pode gastar quotas grátis; a vigilância é manual |
| T6 | Ficheiros hostis: PDF, Lenex, FIT (D/E) | pypdf atualizada e auditada no CI. Lenex com `defusedxml`, sem entidades externas. Limites de tamanho e de páginas. Regex dos leitores testadas contra retrocesso exponencial | Os parsers correm no processo da API |
| T7 | SSRF pelos resultados em direto (I) | Só HTTPS na porta 443. IPs privados, loopback e link-local recusados. A ligação vai para o IP verificado (contra DNS rebinding), sem seguir redirects. Prazo e tamanho máximos | — |
| T8 | Injeção de instruções no leitor de IA (T) | A IA só recebe as linhas candidatas aos atletas da equipa. Um resultado só é gravado se o nome, a prova e o tempo estiverem impressos nessa linha. A IA não decide permissões | Um PDF com tempos errados impressos continua errado: a fonte é o organizador |
| T9 | Envenenamento ou inferência no modelo partilhado (T/I) | Só clubes autenticados enviam linhas, em lotes limitados. O modelo servido não tem nomes nem ids. `ML_REDE=off` volta ao modelo base sem build | A robustez a contribuições maliciosas e a privacidade das folhas são revistas antes de entrar um segundo clube |
| T10 | Atleta vê dados das colegas (I) | Políticas por papel. O snapshot do atleta só traz os seus dados; das colegas aparecem apenas ids opacos nas listas de treinos e provas, sem nomes, emails, nascimento nem saúde (verificado a 29/12) | — |
| T11 | Telemóvel partilhado na piscina (I) | Tempos por enviar guardados por equipa e apagados ao terminar a sessão. Sessão em cookies HttpOnly | Um aparelho comprometido fica fora de âmbito |
| T12 | Edição do ledger ou bloqueio do direito ao apagamento (T) | Sem UPDATE nem DELETE para a API; o interruptor é só do owner. Cascatas testadas pelos caminhos reais | — |
| T13 | Dados pessoais onde não devem estar: logs, Blob, cópias (I) | Logs sem query string nem parâmetros da base. Uploads apagados depois de lidos e varridos. Sem cópias de produção além do PITR e das branches de backup com validade | Os backups guardam dados apagados até expirarem, como diz a política |
| T14 | Fuga ou abuso de segredos (I/E) | gitleaks em todo o histórico, em cada CI e antes de publicar o espelho público. Segredos só nas variáveis cifradas da Vercel e dos Workers. Rotação descrita no runbook | A rotação é manual |
| T15 | Dependência ou Action comprometida (T/E) | Lockfiles. Actions fixadas por SHA. `pip-audit` e `npm audit` bloqueiam o CI. Dependabot | Sem hashes nas dependências Python |

## Fora de âmbito ou aceites

- Ataques aos próprios fornecedores: Cloudflare, Vercel, Neon, Google, Polar e Resend.
- Aparelho do utilizador comprometido.
- Engenharia social.
- Erros impressos pelos organizadores nos documentos oficiais das provas.
