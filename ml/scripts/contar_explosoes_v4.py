"""Previsões explosivas do v4.0 numa pasta da afinação de tune7, ao lado do v3.0 (horizonte dia, reps plausíveis).

Para o v4.0 e para o v3.0 nas mesmas reps (as do MAPE do torneio: sem fallback vazio do v4.0), conta as reps com
média/tempo > 3 ou < 1/3, > 10 ou < 1/10 e > 100 ou < 1/100, e dá o MAPE. Junta o v3.0 nas suas próprias reps e um
resumo das reps > 3× do v4.0. Escreve uma linha em docs/ml/runs.jsonl. De ml/:

  UV_NATIVE_TLS=1 uv run python scripts/contar_explosoes_v4.py .local/ml/g7/afinar/v4-a185fa6dcc \
      --v3 .local/ml/g7/afinar/v4-22ba79a77e
"""
import argparse
import json
from pathlib import Path

import numpy as np
import pandas as pd

import torneio_v4 as t
from aquastats_ml import v4_eval as ev


def clube(job) -> pd.DataFrame:
    p4, p3, seed = job
    f4 = ev.load_club(p4 / "tune7", seed, "dia", ["v4.0"])
    f3 = ev.load_club(p3 / "tune7", seed, "dia", ["v3.0"])
    f = f4.merge(f3[["id", "v3.0_mean", "vazia"]].rename(columns={"vazia": "vazia3"}), on="id", validate="1:1")
    if len(f) != len(f4) or len(f) != len(f3):
        raise ValueError(f"semente {seed}: as reps das duas pastas não coincidem")
    ctx = pd.read_csv(p4 / "tune7" / f"{seed}_ctx.csv", usecols=["id", "sessao"])
    return f.merge(ctx, on="id", validate="1:1")


def contagens(media: pd.Series, tempo: pd.Series) -> dict:
    r = media / tempo
    return dict(n=int(r.notna().sum()), gt3=int(((r > 3) | (r < 1 / 3)).sum()), acima3=int((r > 3).sum()),
                abaixo3=int((r < 1 / 3).sum()), gt10=int(((r > 10) | (r < 0.1)).sum()),
                gt100=int(((r > 100) | (r < 0.01)).sum()),
                mape=float(np.nansum(np.abs(media - tempo) / tempo) / r.notna().sum() * 100))


def main(argv: list[str] | None = None) -> dict:
    ap = argparse.ArgumentParser()
    ap.add_argument("pasta", help="pasta da afinação com o v4.0 (relativa à raiz do repositório)")
    ap.add_argument("--v3", help="pasta com o v3.0 das mesmas sementes (por omissão, a mesma)")
    ap.add_argument("--sementes", default="20001-20048")
    ap.add_argument("--runs", default=str(t.RUNS))
    a = ap.parse_args(argv)
    lo, hi = map(int, a.sementes.split("-"))
    seeds = list(range(lo, hi + 1))
    p4, p3 = t.ROOT / a.pasta, t.ROOT / (a.v3 or a.pasta)
    f = pd.concat(t._pool(clube, [(p4, p3, s) for s in seeds]), ignore_index=True)
    g = f[~f["vazia"]]  # as reps do MAPE do torneio
    mesmas = bool(g["v4.0_mean"].notna().all() and g["v3.0_mean"].notna().all())
    own = f[~f["vazia3"]]
    out = {"v3.0": contagens(own["v3.0_mean"], own["timeS"]), "v3.0@v4": contagens(g["v3.0_mean"], g["timeS"]),
           "v4.0": contagens(g["v4.0_mean"], g["timeS"]), "mesmasReps": mesmas}
    r = g["v4.0_mean"] / g["timeS"]
    x = g[(r > 3) | (r < 1 / 3)]
    if len(x):
        inicio = pd.to_datetime(f.groupby("seed")["data"].min())
        r3 = x["v3.0_mean"] / x["timeS"]
        out["explosoesV4"] = dict(
            sessoes=int(x[["seed", "sessao"]].drop_duplicates().shape[0]), clubes=int(x["seed"].nunique()),
            primeiraSemana=float(((pd.to_datetime(x["data"]) - inicio.reindex(x["seed"]).values).dt.days < 7).mean()),
            v3TambemGt3=int(((r3 > 3) | (r3 < 1 / 3)).sum()))
    t._linha(Path(a.runs), "tune7", seeds, "contar_explosoes_v4", pasta=a.pasta, pastaV3=a.v3 or a.pasta, **out)
    print(json.dumps(out, ensure_ascii=False, indent=1))
    return out


if __name__ == "__main__":
    main()
