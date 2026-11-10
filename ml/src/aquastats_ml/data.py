"""Lê a exportação da T29 (`<célula>_<semente>_{reps,pred}.csv` + manifest.json) e valida o gerador."""
import json
import re
from pathlib import Path

import pandas as pd

DATASHEET = Path(__file__).resolve().parents[3] / "docs" / "ml" / "datasheet-gerador.md"


def datasheet_sha(path: Path = DATASHEET) -> str:
    m = re.search(r"SHA-256 synthetic5\.ts:\s*`([0-9a-f]{64})`", path.read_text(encoding="utf-8"))
    if not m:
        raise ValueError("SHA-256 do synthetic5.ts não encontrado no datasheet.")
    return m.group(1)


def validate(export_dir: Path, seeds: list[int], datasheet: Path = DATASHEET) -> dict:
    """Manifest da exportação, depois de confirmar gerador 5.0, SHA-256 do datasheet e sementes exportadas."""
    manifest = json.loads((export_dir / "manifest.json").read_text(encoding="utf-8"))
    if manifest["generator"] != "5.0":
        raise ValueError(f"Gerador {manifest['generator']} != 5.0")
    if manifest["generatorSha256"] != datasheet_sha(datasheet):
        raise ValueError("SHA-256 do gerador na exportação difere do datasheet.")
    if missing := sorted(set(seeds) - set(manifest["seeds"])):
        raise ValueError(f"Sementes não exportadas: {missing}")
    return manifest


def load(export_dir: Path, seeds: list[int], datasheet: Path = DATASHEET) -> pd.DataFrame:
    """Uma linha por (rep, preditor, horizonte), com `cell` e `seed`. `verdade`/`capacidade`/`limpa` são rótulos."""
    manifest = validate(export_dir, seeds, datasheet)
    frames = []
    for cell in manifest["cells"]:
        for seed in seeds:
            reps = pd.read_csv(export_dir / f"{cell}_{seed}_reps.csv")
            pred = pd.read_csv(export_dir / f"{cell}_{seed}_pred.csv")
            df = pred.merge(reps, left_on="rep", right_on="id", how="left", validate="m:1")
            frames.append(df.assign(cell=cell, seed=seed))
    return pd.concat(frames, ignore_index=True)
