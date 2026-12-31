# Aquastats

[![CI](https://github.com/tomascms/aquastats/actions/workflows/ci.yml/badge.svg)](https://github.com/tomascms/aquastats/actions/workflows/ci.yml)
[![CodeQL](https://github.com/tomascms/aquastats/actions/workflows/github-code-scanning/codeql/badge.svg)](https://github.com/tomascms/aquastats/security/code-scanning)
[![Licence: proprietary](https://img.shields.io/badge/licence-proprietary-lightgrey)](LICENSE)
[![Live: aquastats.net](https://img.shields.io/badge/live-aquastats.net-0b2545)](https://aquastats.net)

**Poolside timing and training analysis for swimming coaches, in production at [aquastats.net](https://aquastats.net).**
Coaches time every rep on a phone and get one plain answer per screen: how the session went, whether a swimmer is improving, why a race went the way it did.

Designed, built and run by one person. Portuguese UI with a full English translation. Português: [README.pt.md](README.pt.md).

## Screenshots

All screenshots come from a local demo with a **synthetic team** ("Sintético N"), never real swimmers.

<table>
  <tr>
    <td align="center" width="33%"><img src="docs/img/mobile-today.webp" width="250" alt="Coach home: this week against the same days of last week, and the calendar"><br><sub>Coach home: the week at a glance</sub></td>
    <td align="center" width="33%"><img src="docs/img/mobile-matrix.webp" width="250" alt="Timing grid with swimmers in rows, reps in columns and a numeric keypad"><br><sub>Poolside timing grid, works offline</sub></td>
    <td align="center" width="33%"><img src="docs/img/mobile-session.webp" width="250" alt="Session page: what happened in each set, and each rep today against the same rep last time"><br><sub>"What happened in this session?"</sub></td>
  </tr>
  <tr>
    <td align="center"><img src="docs/img/mobile-profile.webp" width="250" alt="Swimmer summary: training trend, load and fatigue, last race"><br><sub>"How is this swimmer doing?"</sub></td>
    <td align="center"><img src="docs/img/mobile-race.webp" width="250" alt="Race analysis against the personal best: reaction, splits, taper"><br><sub>"Why did the race go this way?"</sub></td>
    <td align="center"><img src="docs/img/mobile-swimmer.webp" width="250" alt="Swimmer's own page with their last session written for them"><br><sub>The swimmer's own view</sub></td>
  </tr>
</table>

<table>
  <tr>
    <td align="center" width="50%"><img src="docs/img/desktop-session.webp" alt="Training analysis on desktop: calendar and session report side by side"><br><sub>Training analysis (desktop)</sub></td>
    <td align="center" width="50%"><img src="docs/img/desktop-profile.webp" alt="Swimmer profile on desktop with training, load and race cards"><br><sub>Swimmer profile (desktop)</sub></td>
  </tr>
</table>

## What it does

- **Workouts and timing:** a workout builder (blocks, sets, send-offs, gear, splits) and a timing grid with an
  offline queue. Every save is idempotent and ordered by the device's edit time, so two coaches never overwrite
  each other. A time can be written to the hundredth, the tenth or the whole second, and the app keeps that
  precision instead of pretending it is exact.
- **Training analysis:** each swimmer is compared with their own typical error (Hopkins, Pyne), certainty is
  stated in words, and every sentence points to the data behind it.
- **Two comparisons per time, after the session:** against what the swimmer usually does and against what the
  model expected that day (form and readiness, which an average cannot see). Each reads faster, within or slower.
- **On paper:** a workout exports as a PDF plan for the pool deck and, after the session, as a PDF of its times.
- **Meets:** entries and results from official files (Lenex or PDF, AI-assisted reading checked value by value
  against the document text), live results, and race analysis against the personal best.
- **Season and load:** macro/mesocycles, zone distribution per phase, weekly load against effort, sleep and times.
- **Swimmers:** their own trend, goals, records and wellness log, written for them; teammates see none of it.

Why each screen looks the way it does, with sources: [docs/natacao/](docs/natacao/benchmark-visualizacao.md).

## Architecture

```mermaid
flowchart LR
  P[Phone / browser] -->|HTTPS| W[Cloudflare Worker<br/>Next.js 16 via OpenNext]
  W -->|/api/v1/* proxy, X-Edge-Auth| A[Vercel<br/>FastAPI · fra1]
  A -->|aquastats_api · RLS| D[(Neon Postgres 18<br/>eu-central-1)]
  A -->|aquastats_auth · sign-in only| D
  A --> G[Workers AI / Gemini<br/>document reading]
  A --> X[Polar · Google OAuth · email]
  C[Cloudflare Worker aquastats-ai<br/>nightly jobs] -->|backup · retention · model training| A
  W -.->|Web Worker in the browser| M[Prediction model<br/>base + network layer]
  A -.->|latest trained trees, cached offline| M
```

| Layer | Stack |
|---|---|
| Web | Next.js 16, React 19, TypeScript, Tailwind 4 on Cloudflare Workers (OpenNext) |
| API | FastAPI, Python 3.12, SQLAlchemy, psycopg 3 on Vercel (Python functions) |
| Data | Neon Postgres 18 with row-level security, secrets in Vercel environment variables |
| AI and jobs | Cloudflare Workers AI ([`apps/ai-worker`](apps/ai-worker/README.md)) for PDF reading, plus its crons: keep the API warm, daily backup, retention, nightly model training |
| Model | State model in the browser (TypeScript, Web Worker) plus a network layer of gradient-boosted trees (LightGBM) trained on the API every night |
| CI | GitHub Actions, CodeQL, gitleaks, pip-audit, npm audit |

Data model, flows and decisions: [docs/arquitetura.md](docs/arquitetura.md) and [docs/adr/](docs/adr/).

### Trade-offs

| Choice | What it buys | What it costs |
|---|---|---|
| Cloudflare Workers (OpenNext) + Vercel Hobby (FastAPI) + Neon, at €0 | No fixed bill and no card on file: Vercel pauses instead of charging, Neon suspends its compute when idle. Uploads over 4 MB go through a private Vercel Blob, rate limiting runs at the Cloudflare edge, and a 5-minute cron keeps the API warm ([runbooks](docs/runbooks.md)) | The first request after Neon idles waits for it to wake up. Vercel Hobby is for non-commercial use. There are no paid automatic alerts, only logs and a manual check |
| Row-level security in Postgres | Tenant isolation does not depend on every query being right. A query without context returns nothing ([ADR 0002](docs/adr/0002-roles-e-rls.md)) | Every request sets user, team and role in the transaction. Two database roles to manage. The isolation tests have to run against a real Postgres |
| ML in the browser (TypeScript, Web Worker) | No inference server and no cost per prediction. Navigation never waits for the model ([ADR 0003](docs/adr/0003-snapshot-e-modelo-fora-do-main-thread.md)) | The model has to live in TS. With 30 swimmers × 4 seasons, the first request of a session runs a full pass of about 3 s, and a reload runs it again ([ML card §6](docs/ml/README.md)). Python libraries (LightGBM, MixedLM) stay in the offline harness, where they did not beat v1 ([case study](docs/portfolio/caso-ml.md)) |
| One model for every club: trained on the server, run in the browser | The network layer learns from comparable situations in other clubs while each club still reads only its own rows. Running it stays free and works offline, because the browser keeps the last trees. `ML_REDE` switches the layer off at runtime without a build, and a club can be left out of training (`teams.ml_rede`) ([monitoring](docs/ml/monitorizacao.md)). One club's bad data has a bounded pull, no rule of the model stands for fewer than 3 swimmers, wellness data goes in only with the athlete's separate permission, and anyone can object ([measured on simulated clubs](docs/ml/experiments.md)) | Training has to fit a free Vercel function (LightGBM, under 300 s). Every prediction goes to an append-only ledger before the time exists, so the model can be judged later, but it has not met real times yet: the January 2027 pilot is its first measurement |

## Engineering highlights

Measured locally on a synthetic team (32 swimmers × 4 seasons, 71,636 times) with RLS on and a throttled phone
(Lighthouse, 4G, 4× CPU). Method and noise: [docs/release/desempenho.md](docs/release/desempenho.md).

| What | Before | After |
|---|---:|---:|
| Timing grid, Largest Contentful Paint | 21.8 s | 3.8 s |
| Timing grid, Total Blocking Time | 10,331 ms | 40 ms |
| Bytes until the grid is usable | 3.9 MB | 0.4 MB |
| Opening a swimmer / a session (client navigation) | 1.9 s / 1.0 s | 0.14 s / 0.08 s |
| `PUT /times` p95, 20 coaches with heavy reads | 375 ms | 121 ms |
| 8 concurrent writes to the same cell | 5 failed | 0 failed |

- **Tenant isolation in the database, not only in the UI:** every request sets the user, team and role in the
  transaction and Postgres policies filter the rows; a query without context returns nothing.
- **Offline-first timing:** taps go to a local queue and sync later; versioned writes make retries safe.
- **Heavy work off the main thread:** the prediction model runs in a Web Worker and the coach's data arrives as
  one snapshot, so navigation never waits on the network ([ADR 0003](docs/adr/0003-snapshot-e-modelo-fora-do-main-thread.md)).
- **Decision-first dashboards:** one question per screen, a verdict in words, the number behind it
  ([ADR 0004](docs/adr/0004-dashboards-orientados-a-decisao-do-treinador.md)).

## Security

- Row-level security with two database roles without `BYPASSRLS`: one for team requests, one only for sign-in.
  Checked by 100 tests against a real Postgres (cross-team reads and writes, cascades, races).
- argon2id, HttpOnly/Secure/SameSite sessions, origin-based CSRF checks, rate limits, no account enumeration.
- Strict Content-Security-Policy with a fresh nonce per request (`'strict-dynamic'`, no inline scripts), and
  Cloudflare Turnstile on sign-in and sign-up, verified at the edge.
- The API only accepts traffic from the edge worker (`X-Edge-Auth`); SSRF guards on outbound fetches.
- Deleting a swimmer or an account deletes everything that belongs to them, predictions included.
- gitleaks over the full history, `pip-audit` and `npm audit` on every PR, CodeQL weekly.
- Threat model and known limits: [docs/security/](docs/security/README.md). Self-audited; not a substitute for a pentest.
  Report a vulnerability: [SECURITY.md](.github/SECURITY.md).

## Prediction model, honestly

Every training rep gets an expected time with an 80 % interval, and after the session the coach sees whether the
swimmer came in faster, within or slower than expected. One model is visible, `rede@1.0`, in two layers:

- **Base, on the device, with the club's data only:** a hierarchical state model (robust Kalman filter) per swimmer,
  sharing strength across teammates. A time written to the tenth or the whole second counts as the middle of its
  interval and weighs less than one written to the hundredth.
- **Network layer, trained on the server across clubs:** gradient-boosted trees correct the day-ahead prediction
  from features the device computes from the club's own past: place in the set and rest, load, sleep and
  recovery, gym, season phase, days to the next race, the club's profile. The final time is base × exp(correction),
  with a conformal interval. Below 200 timed reps there is no network model and the base runs alone. Each club still
  reads only its own rows; only the model sees them all.
- **Where it stands, honestly:** on the synthetic clubs every step beat the one before (first model < v1 < v3 <
  network approach). The shipped network model differs from the one tested there (across clubs, new features,
  precision weights) and, by the owner's decision, was not re-measured before the pilot. The pilot from January
  2027 is its first measurement on real times, judged only on predictions logged before each time existed
  ([pre-registration](docs/ml/piloto-rede-pre-registo.md), approved 2026-12-12). Race predictions exist in the engine but are
  not shown.
- Every attempt, including the ones that failed, is logged: [docs/ml/](docs/ml/README.md).
- A second generation (LightGBM quantiles + CQR, mixed effects) did not beat v1.0.1 and stopped under the
  pre-registered rule. Case study, in Portuguese: [docs/portfolio/caso-ml.md](docs/portfolio/caso-ml.md).

## Repository layout

```
apps/
  web/        Next.js site: coach and swimmer UI, API proxy, prediction model in a Web Worker
  api/        FastAPI: business rules, auth, RLS, official file imports, migrations
  ai-worker/  Cloudflare Worker that reads meet PDFs
docs/         architecture, ADRs, security, runbooks, ML model card, coach logic, release notes
.github/      CI workflow, issue and PR templates, contributing guide, security policy
```

Each app has its own README: [web](apps/web/README.md) · [api](apps/api/README.md) · [ai-worker](apps/ai-worker/README.md).
Documentation index: [docs/README.md](docs/README.md).

## Run it locally (synthetic data only)

You need Python 3.12, Node 20+ and a local Postgres 16+ with `trust` auth. Everything below is local: the API
refuses to start against the production database and the generator only writes made-up data.

```bash
# 1. Local database with the full schema and migrations
cd apps/api
python -m venv .venv && .venv/Scripts/pip install -r requirements-dev.txt
.venv/Scripts/python scripts/build_local_db.py postgresql://postgres@127.0.0.1:5432/postgres aquastats_demo

# 2. Synthetic team: 30 swimmers, 4 seasons, ~70k times and 1,800 races
cd ../web && npm ci
npx tsx scripts/export-synthetic.ts --athletes 30 --seasons 4 --seed 9001 --out ../../.local/synthetic.json
cd ../api && DATABASE_URL=postgresql://postgres@127.0.0.1:5432/aquastats_demo .venv/Scripts/python scripts/seed_synthetic.py ../../.local/synthetic.json

# 3. API (RLS must be on for the aquastats_api and aquastats_auth roles)
DATABASE_ENABLE_RLS=true APP_ENV=development APP_URL=http://127.0.0.1:3000 API_URL=http://127.0.0.1:8000 \
  DATABASE_URL=postgresql://aquastats_api@127.0.0.1:5432/aquastats_demo \
  AUTH_DATABASE_URL=postgresql://aquastats_auth@127.0.0.1:5432/aquastats_demo \
  SESSION_SECRET=local-demo-secret-0123456789abcdef-0123456789 \
  PYTHONPATH=src .venv/Scripts/uvicorn app.main:app --port 8000

# 4. Web
cd ../web && API_URL=http://127.0.0.1:8000 APP_URL=http://127.0.0.1:3000 npm run dev
```

Open `http://127.0.0.1:3000` (not `localhost`) and sign in as `treinador@demo.aquastats.test` (coach) or
`atleta@demo.aquastats.test` (swimmer). The demo password is at the top of
[`apps/api/scripts/seed_synthetic.py`](apps/api/scripts/seed_synthetic.py) and only works on local databases.

## Tests and CI

| Command | Covers |
|---|---|
| `cd apps/api && pytest` | 250 API tests; with `TEST_ADMIN_DATABASE_URL` also the 100 that need a real Postgres (RLS, cascades, races) |
| `cd apps/web && npm test` | 500 logic tests (node:test), including the model's golden tests and the network layer |
| `cd apps/web && npm run e2e` | Playwright on a phone viewport against the demo: timing a rep, swimmer summary, race analysis, training report, swimmer view, CSP |
| `npx next typegen && npx tsc --noEmit`, `npm run lint` | Types and lint |
| `npx tsx scripts/ml-backtest.ts --seeds tune …` | Model backtest ([docs/ml/harness.md](docs/ml/harness.md)) |

CI runs all of it on every PR with Postgres 18 (the E2E job builds a synthetic team, starts the API with RLS on
and the production build of the site), plus `pip-audit`, `npm audit`, gitleaks and the production build.

## Deployment and operations

Official CLIs only (`wrangler`, `vercel`), run by a manual GitHub workflow: it publishes only from `main`, only a
commit whose CI is green, the API first and then the site and the AI worker. Migrations are rehearsed on a Neon
staging branch before production. Rollback, restore and incident runbooks: [docs/runbooks.md](docs/runbooks.md).
Changes per version: [CHANGELOG.md](CHANGELOG.md).

## Licence

Copyright (c) 2026 Tomás Sousa. Proprietary, all rights reserved ([LICENSE](LICENSE)). The code is public to read, not to reuse
([ADR 0001](docs/adr/0001-licenca-e-autoria.md)).
