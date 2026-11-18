"""Contagem do S3 (`v3_eval.s3`) por célula R17 em tune5, só do gerador (nenhum modelo): confere a implementação com as
contagens do pré-registo §2 (`docs/ml/gerador-6-realismo.txt`, 15 sementes, aqui ÷ 3). Todas as reps com tempo (treino
e provas, como a §2) e só as de treino (as que o pacote 3 avalia, Adenda A1 P1). Uso (de ml/):
`python scripts/count_s3.py ../.local/ml/g6`."""
import sys
from pathlib import Path

import pandas as pd

from aquastats_ml import v3_eval
from aquastats_ml.export6 import _atleta
from aquastats_ml.seeds import SEED_SETS

PRE_REGISTO = {"arranque": 272814, "esparso": 41469, "tipico": 329001, "denso": 133368}  # dia, 15 sementes

g6 = Path(sys.argv[1])
fs = []
for s in SEED_SETS["tune5"]:
    g = pd.read_csv(g6 / f"{s}_g6.csv", usecols=["atleta", "data", "sessao", "turno", "serie", "rep", "distancia", "estilo", "serie_prova"])
    grupo = pd.read_csv(g6 / "max-dn" / f"{s}_reps.csv", usecols=["atleta", "grupo"]).groupby("atleta")["grupo"].first()
    g["grupo"] = _atleta(g).map(grupo)
    fs.append(pd.DataFrame({"cell": v3_eval.cells(g).to_numpy(), "s3": v3_eval.s3(g).to_numpy(), "prova": g["serie_prova"].to_numpy(bool)}))
f = pd.concat(fs, ignore_index=True)
out = pd.DataFrame({"todas": f[f["s3"]].groupby("cell").size(), "treino": f[f["s3"] & ~f["prova"]].groupby("cell").size(),
                    "pre_registo_div3": pd.Series(PRE_REGISTO) / 3}).reindex(list(v3_eval.CELLS))
print(out.round(0).to_string())
