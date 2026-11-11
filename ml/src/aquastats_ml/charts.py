"""uv run python -m aquastats_ml.charts [--out docs/portfolio/img]

Gráficos do caso de portefólio, só a partir dos resultados já gravados em docs/ml/results/ (não corre modelos, não
lê sementes, não escreve em runs.jsonl). SVG escrito à mão: sem dependências novas."""
import argparse
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
RESULTS = ROOT / "docs/ml/results"
CELLS = ["arranque", "esparso", "tipico", "denso"]
H1_COLOR, V2_COLOR, INK, MUTED, GRID = "#1f5f99", "#c2571a", "#1b1f24", "#5b6470", "#e3e6ea"
FONT = "font-family='system-ui,-apple-system,Segoe UI,Helvetica,Arial,sans-serif'"


def _load(name: str, results: Path) -> dict:
    return json.loads((results / f"{name}.json").read_text(encoding="utf-8"))


def _pt(v: float, d: int = 2) -> str:
    return f"{v:.{d}f}".replace(".", ",").replace("-", "−")


def advantage_rows(results: Path = RESULTS) -> list[tuple[str, str, list[tuple[str, float, float, float]]]]:
    """Por grupo: (rótulo, cor, [(célula, v, lo, hi)]), com v = MAPE(alternativa) − MAPE(v1.0.1) em pp.

    H1 grava ΔX = v1 − baseline (o sinal inverte-se); H2/H3a gravam ΔX = candidato − v1 (fica)."""
    h1 = _load("v2-h1", results)["pairs"]
    groups = []
    for key, label in (("devia_fazer", "H1 · vs «devia fazer»"), ("media_movel_5", "H1 · vs média móvel 5"),
                       ("ridge", "H1 · vs ridge (α = 100)")):
        cells = h1[key]["cells"]
        groups.append((label, H1_COLOR, [(c, -cells[c]["dmape"], -cells[c]["hi"], -cells[c]["lo"]) for c in CELLS]))
    for name, label in (("v2-h2", "H2 · LightGBM quantis + CQR"), ("v2-h3a", "H3a · MixedLM")):
        cells = _load(name, results)["comparison"]["cells"]
        groups.append((label, V2_COLOR, [(c, cells[c]["dmape"], cells[c]["lo"], cells[c]["hi"]) for c in CELLS]))
    return groups


def coverage_rows(results: Path = RESULTS, horizon: str = "dia") -> list[tuple[str, str, float, list[float]]]:
    """(rótulo, cor, cobertura global, coberturas dos grupos sexo × escalão que decidem), leitura literal (§4.5.5)."""
    rows = []
    for name, label, color, key in (("v2-h1", "v1.0.1 (H1)", H1_COLOR, "coberturaV1"),
                                    ("v2-h2", "H2 · LightGBM + CQR", V2_COLOR, "cobertura"),
                                    ("v2-h3a", "H3a · MixedLM", V2_COLOR, "cobertura")):
        d = _load(name, results)
        cov = (d["pairs"]["devia_fazer"] if "pairs" in d else d["comparison"])[key][horizon]
        rows.append((label, color, cov["global"], [g["value"] for g in cov["grupos"] if g["decide"]]))
    return rows


def _svg(w: int, h: int, body: list[str]) -> str:
    return (f"<svg xmlns='http://www.w3.org/2000/svg' width='{w}' height='{h}' viewBox='0 0 {w} {h}' {FONT}>\n"
            f"<rect width='{w}' height='{h}' fill='#ffffff'/>\n" + "\n".join(body) + "\n</svg>\n")


def advantage_svg(groups) -> str:
    w, left, right, top, row, gap = 820, 250, 70, 78, 18, 14
    hi_max = max(hi for _, _, cs in groups for *_, hi in cs)
    xmax = 2 * (int(hi_max // 2) + 1)
    plot_w = w - left - right
    x = lambda v: left + plot_w * v / xmax  # noqa: E731
    n_rows = sum(len(cs) for *_, cs in groups)
    h = top + n_rows * row + len(groups) * (row + gap) + 40
    body = [f"<text x='16' y='26' font-size='16' font-weight='600' fill='{INK}'>Quanto o v1.0.1 erra menos "
            f"(pontos percentuais de MAPE)</text>",
            f"<text x='16' y='46' font-size='12' fill='{MUTED}'>MAPE(alternativa) − MAPE(v1.0.1), horizonte dia, "
            f"sementes de desenvolvimento 7101–7115; IC 95 % BCa por atleta-na-semente (B = 2000).</text>",
            f"<text x='16' y='62' font-size='12' fill='{MUTED}'>À direita de 0: o v1.0.1 é melhor. "
            f"Azul: H1 (baselines, aceite). Laranja: candidatos v2 (rejeitados).</text>"]
    y_end = h - 34
    for t in range(0, xmax + 1, 2):
        body.append(f"<line x1='{x(t):.1f}' y1='{top - 6}' x2='{x(t):.1f}' y2='{y_end}' stroke='{GRID}'/>")
        body.append(f"<text x='{x(t):.1f}' y='{y_end + 16}' font-size='11' fill='{MUTED}' text-anchor='middle'>{t}</text>")
    body.append(f"<line x1='{x(0):.1f}' y1='{top - 6}' x2='{x(0):.1f}' y2='{y_end}' stroke='{INK}'/>")
    y = top
    for label, color, cells in groups:
        body.append(f"<text x='16' y='{y + 12}' font-size='12' font-weight='600' fill='{color}'>{label}</text>")
        y += row
        for c, v, lo, hi in cells:
            cy = y + row / 2
            body.append(f"<text x='32' y='{cy + 4:.1f}' font-size='11' fill='{MUTED}'>{c}</text>")
            body.append(f"<line x1='{x(lo):.1f}' y1='{cy:.1f}' x2='{x(hi):.1f}' y2='{cy:.1f}' stroke='{color}' "
                        f"stroke-width='2'/>")
            body.append(f"<circle cx='{x(v):.1f}' cy='{cy:.1f}' r='3.5' fill='{color}'/>")
            body.append(f"<text x='{w - 16}' y='{cy + 4:.1f}' font-size='11' fill='{INK}' text-anchor='end'>"
                        f"{_pt(v)}</text>")
            y += row
        y += gap
    return _svg(w, h, body)


def coverage_svg(rows, horizon: str = "dia") -> str:
    w, left, right, top, row = 820, 190, 70, 84, 40
    lo_x, hi_x = 0.55, 1.0
    plot_w = w - left - right
    x = lambda v: left + plot_w * (v - lo_x) / (hi_x - lo_x)  # noqa: E731
    y_end = top + len(rows) * row
    h = y_end + 40
    body = [f"<text x='16' y='26' font-size='16' font-weight='600' fill='{INK}'>Cobertura do intervalo a 80 %</text>",
            f"<text x='16' y='46' font-size='12' fill='{MUTED}'>Horizonte {horizon}, desenvolvimento 7101–7115, "
            f"leitura literal (uma rep servida pelo fallback, sem intervalo, conta como não coberta).</text>",
            f"<text x='16' y='62' font-size='12' fill='{MUTED}'>Faixa: alvo pré-registado [0,77; 0,83]. Pontos: "
            f"grupos sexo × escalão com n ≥ 200. Traço e número: global.</text>",
            f"<rect x='{x(0.77):.1f}' y='{top - 6}' width='{x(0.83) - x(0.77):.1f}' height='{y_end - top + 6}' "
            f"fill='#2e8b57' fill-opacity='0.14'/>",
            f"<line x1='{x(0.80):.1f}' y1='{top - 6}' x2='{x(0.80):.1f}' y2='{y_end}' stroke='#2e8b57' "
            f"stroke-dasharray='4 3'/>"]
    for i in range(int(lo_x * 100), int(hi_x * 100) + 1, 5):
        t = i / 100
        body.append(f"<text x='{x(t):.1f}' y='{y_end + 16}' font-size='11' fill='{MUTED}' text-anchor='middle'>"
                    f"{_pt(t)}</text>")
    for k, (label, color, glob, groups) in enumerate(rows):
        cy = top + k * row + row / 2
        body.append(f"<line x1='{left}' y1='{cy:.1f}' x2='{w - right}' y2='{cy:.1f}' stroke='{GRID}'/>")
        body.append(f"<text x='16' y='{cy + 4:.1f}' font-size='12' fill='{INK}'>{label}</text>")
        body += [f"<circle cx='{x(v):.1f}' cy='{cy:.1f}' r='4' fill='{color}' fill-opacity='0.45'/>" for v in groups]
        body.append(f"<line x1='{x(glob):.1f}' y1='{cy - 11:.1f}' x2='{x(glob):.1f}' y2='{cy + 11:.1f}' "
                    f"stroke='{INK}' stroke-width='2.5'/>")
        body.append(f"<text x='{w - 16}' y='{cy + 4:.1f}' font-size='12' fill='{INK}' text-anchor='end'>{_pt(glob, 3)}</text>")
    return _svg(w, h, body)


def main(argv: list[str] | None = None, results: Path = RESULTS) -> list[Path]:
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default=str(ROOT / "docs/portfolio/img"))
    out = Path(ap.parse_args(argv).out)
    out.mkdir(parents=True, exist_ok=True)
    files = {"delta-mape.svg": advantage_svg(advantage_rows(results)),
             "cobertura.svg": coverage_svg(coverage_rows(results))}
    for name, svg in files.items():
        (out / name).write_text(svg, encoding="utf-8", newline="\n")
    return [out / n for n in files]


if __name__ == "__main__":
    print("\n".join(str(p) for p in main()))
