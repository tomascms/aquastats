# Harness ML v2 (offline)

Nunca corre no CI (nenhum workflow o referencia). Lê a exportação de `.local/ml/` (T29).

```bash
cd ml
uv run python -m aquastats_ml.benchmark --seeds dev [--experiment H1] [--save nome]
uv run pytest -q
uv run python -m aquastats_ml.charts   # gráficos de docs/portfolio/ a partir de docs/ml/results/ (não corre modelos)
```

Sementes 8001–8015 (`confirm`) são de uso único; 2001–2015, 4001–4015 e 6201–6215 são sempre recusadas.
Cada corrida (também a falhada) deixa uma linha em `docs/ml/runs.jsonl`.

`UV_SYSTEM_CERTS=1` (ou `UV_NATIVE_TLS=1`) é só local (interceção SSL do AVG); nunca o gravar como predefinição.
