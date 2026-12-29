"""Real PDF bytes through pypdf and the SPLASH reader.

The other reader tests start from text that was already extracted, so a pypdf upgrade that changed the extraction
(spaces between columns, line order, accented letters) would otherwise pass the suite and only show up as a meet
that no longer imports."""

import zlib

import pytest

from app.domain.lenex import LenexError
from app.domain.splash_pdf import extract_pages, parse_splash_pdf


def _pdf(lines: list[list[tuple[int, str]]]) -> bytes:
    """One A4 page in Helvetica. Each line is a list of (x, text) runs at the same height, placed like the columns
    of a SPLASH Meet Manager printout; the content stream is compressed, as in the real files."""
    ops = ["BT", "/F1 9 Tf"]
    y = 800
    for runs in lines:
        for x, text in runs:
            escaped = text.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")
            ops.append(f"1 0 0 1 {x} {y} Tm ({escaped}) Tj")
        y -= 14
    ops.append("ET")
    content = zlib.compress("\n".join(ops).encode("cp1252"))
    objects = [
        b"<< /Type /Catalog /Pages 2 0 R >>",
        b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
        b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
        b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>",
        b"<< /Length %d /Filter /FlateDecode >>\nstream\n" % len(content) + content + b"\nendstream",
    ]
    out = bytearray(b"%PDF-1.4\n%\xe2\xe3\xcf\xd3\n")
    offsets = []
    for number, body in enumerate(objects, start=1):
        offsets.append(len(out))
        out += b"%d 0 obj\n" % number + body + b"\nendobj\n"
    xref = len(out)
    out += b"xref\n0 %d\n0000000000 65535 f \n" % (len(objects) + 1)
    out += b"".join(b"%010d 00000 n \n" % offset for offset in offsets)
    out += b"trailer\n<< /Size %d /Root 1 0 R >>\nstartxref\n%d\n%%%%EOF\n" % (len(objects) + 1, xref)
    return bytes(out)


RESULTS = [
    [(40, "Splash Meet Manager, 11.80000 Registered to Clube Exemplo")],
    [(40, "Torneio de Inverno Exemplo")],
    [(40, "Guimarães, 06 - 07/06/2026")],
    [(40, "Resultados"), (300, "Piscina de 25 m")],
    [(40, "Prova 36, Masculinos, 100m Livres")],
    [(40, "06/06/2026 - 09:30")],
    [(40, "Lugar"), (70, "Nome"), (190, "AN"), (210, "Clube"), (330, "Tempo"), (370, "Pontos"), (420, "50m"), (460, "100m")],
    [(40, "1."), (60, "TESTE, Rui Exemplo"), (190, "09"), (210, "Vitória Sport Clube"), (330, "52.37"), (370, "695"),
     (400, "Q"), (420, "25.26"), (460, "27.11")],
    [(40, "2."), (60, "EXEMPLO, João Ficticio"), (190, "10"), (210, "Clube Natação Exemplo"), (330, "55.01"), (370, "612")],
]


def test_a_printed_results_page_reads_into_swims():
    parsed = parse_splash_pdf(_pdf(RESULTS))

    meet = parsed.meet
    assert parsed.kind == "results"
    assert (meet.name, meet.city, meet.course, meet.start, meet.end) == (
        "Torneio de Inverno Exemplo", "Guimarães", "scm", "2026-06-06", "2026-06-07"
    )
    swims = {
        (a.last_name, a.first_name, club.name): [(r.stroke, r.distance_m, r.time_s, [(s.at_m, s.time_s) for s in r.splits]) for r in a.results]
        for club in meet.clubs
        for a in club.athletes
    }
    assert swims == {
        ("Teste", "Rui Exemplo", "Vitória Sport Clube"): [("free", 100, 52.37, [(50, 25.26)])],
        ("Exemplo", "João Ficticio", "Clube Natação Exemplo"): [("free", 100, 55.01, [])],
    }


def test_each_column_of_a_line_stays_on_that_line():
    page = extract_pages(_pdf(RESULTS))[0]
    lines = [" ".join(line.split()) for line in page.splitlines() if line.strip()]
    assert "1. TESTE, Rui Exemplo 09 Vitória Sport Clube 52.37 695 Q 25.26 27.11" in lines


@pytest.mark.parametrize("data", [b"%PDF-1.4\nnot really a pdf", b"", b"\x00" * 64])
def test_an_unreadable_file_is_refused_with_a_message(data):
    with pytest.raises(LenexError):
        extract_pages(data)
