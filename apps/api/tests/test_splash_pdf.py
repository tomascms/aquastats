import pytest
from fastapi import HTTPException

from app.domain.lenex import name_score
from app.domain.live_results import normalize_url
from app.domain.splash_pdf import _result_line, _start_line, _text_dates

EVENT_100 = {"num": 36, "dist": 100, "stroke": "free", "gender": "M"}
EVENT_1500 = {"num": 1, "dist": 1500, "stroke": "free", "gender": "F"}
EVENT_50 = {**EVENT_100, "dist": 50}  # 31.53 is a 50 m time: no one swims 100 m that fast


def test_result_line_with_lap_columns():
    person, result = _result_line(
        "1. TESTE, Rui Exemplo 09 Vitória Sport Clube 52.37 695 Q 25.26 27.11", EVENT_100, [50, 100], "2026-07-26", 2026
    )
    assert (person.last, person.first, person.year, person.club) == ("Teste", "Rui Exemplo", 2009, "Vitória Sport Clube")
    assert result.time_s == 52.37 and [(s.at_m, s.time_s) for s in result.splits] == [(50, 25.26)]


def test_result_line_with_nation_reaction_and_glued_club():
    person, result = _result_line(
        "34. EXEMPLO, Ana Ficticia 11 POR Academico Viseu Futebol Clube2:24.18 +0,84 471", {**EVENT_100, "dist": 200}, [], None, 2026
    )
    assert person.club == "Academico Viseu Futebol Clube" and result.time_s == 144.18 and result.reaction_s == 0.84


def test_result_line_ignores_withdrawn_and_noise():
    assert _result_line("RN 50m Open 25.25 MODELO, Ana Demo EDV Funchal 30/03/2023", EVENT_100, [], None, 2026) is None
    assert _result_line("Juvenis", EVENT_100, [], None, 2026) is None


def test_start_line_glued_lane_and_licence():
    person, entry = _start_line(
        "3AMOSTRA, Carla Demo 11 900001Porto 19:34.5350m___:___.___", EVENT_1500, 1, "2026-07-23", "9:00", 2026
    )
    assert (person.last, person.license, person.club, person.year) == ("Amostra", "900001", "Porto", 2011)
    assert (entry.lane, entry.heat, entry.entry_time_s, entry.session_time) == (3, 1, 1174.53, "9:00")
    assert _start_line("WDR6ENSAIO, Marta Demo 09 900002Colegio Efanor 18:35.1150m___", EVENT_1500, 2, None, None, 2026) is None



def test_start_line_without_comma_2026_layout():
    person, entry = _start_line(
        "3 Afonso Demo EXEMPLO 900005 12 Vilacondense 38.39 25m 38.39", EVENT_100, 1, "2026-10-17", "9:00", 2026
    )
    assert (person.first, person.last, person.license, person.year, person.club) == ("Afonso Demo", "Exemplo", "900005", 2012, "Vilacondense")
    assert (entry.lane, entry.heat, entry.entry_time_s, entry.entry_course) == (3, 1, 38.39, "scm")
    person, entry = _start_line("1 Leonor Ficticia MODELO-SILVA 900006 12 Lousada Séc.XXI NT NT", EVENT_100, 1, None, None, 2026)
    assert (person.last, person.club, entry.entry_time_s) == ("Modelo-silva", "Lousada Séc.XXI", None)
    assert _start_line("5 Rita Demo AMOSTRA 900007 11 Porto 1:12.92 50m 1:10.44 WDR", EVENT_100, 1, None, None, 2026) is None


def test_meet_dates_written_out():
    assert _text_dates("Penafiel, 17 e 18 de outubro de 2026") == ("2026-10-17", "2026-10-18")
    assert _text_dates("Porto, 31 de outubro e 1 de novembro de 2026") == ("2026-10-31", "2026-11-01")
    assert _text_dates("Braga, 5 de dezembro de 2026") == ("2026-12-05", "2026-12-05")
    assert _text_dates("1 - 1ª Jornada - 1ª Sessão 17/10/2026 - 9:00") is None

def test_two_digit_years_stay_in_the_past():
    person, _ = _result_line("1. PADRAO, Sara Exemplo 98 POR Os Belenenses 31.53 +0,85 419", EVENT_50, [], None, 2026)
    assert person.year == 1998


def test_abbreviated_first_name_matches():
    assert name_score("F. Exemplo", "Francisca Exemplo") == 1.0
    assert name_score("Maria Exemplo", "Francisca Exemplo") < 1.0


def test_live_url_is_restricted():
    assert normalize_url("https://live.swimrankings.net/10242/") == "https://live.swimrankings.net/10242/"
    assert normalize_url("https://live.swimrankings.net/10242/index.html") == "https://live.swimrankings.net/10242/"
    assert normalize_url("https://results.example-federation.org/2026/index.html") == "https://results.example-federation.org/2026/"
    for bad in ("http://live.swimrankings.net/1/", "https://user:pw@evil.example/1/", "https://live.swimrankings.net/../etc/", "https://x.org:8080/a/"):
        with pytest.raises(HTTPException):
            normalize_url(bad)


def test_result_line_without_comma_licence_before_year():
    person, result = _result_line("1. Afonso Demo EXEMPLO 900005 12 Vilacondense 38.39 520", EVENT_100, [], None, 2026)
    assert (person.first, person.last, person.license, person.year, person.club) == ("Afonso Demo", "Exemplo", "900005", 2012, "Vilacondense")
    assert (result.time_s, result.place) == (38.39, 1)


def test_pool_from_record_lines():
    from app.domain.meet_rules import detect_course

    assert detect_course("prova 1 masc., 50m mariposa recordes nacionais 25m open 22.48 recorde territorial 25m juv a 25.01") == "scm"
    assert detect_course("prova 1 masc., 50m mariposa recordes nacionais 50m open 23.10") == "lcm"


def test_result_line_without_birth_year_annp_2026():
    # Splash 11.85 (ANNP, Penafiel 17/10/2026): no year of birth, the licence identifies the swimmer.
    person, result = _result_line("4. Tomas Castro SOUSA 123239 Vitória Sport Clube 34.48 301", EVENT_50, [], None, 2026)
    assert (person.first, person.last, person.year, person.license, person.club) == ("Tomas Castro", "Sousa", None, "123239", "Vitória Sport Clube")
    assert result.time_s == 34.48 and result.place == 4
    # Record lines carry neither year nor licence and stay out.
    assert _result_line("Recorde Territorial 25m Juv A 25.01 Duarte Santos FERREIRA FCP Porto 20/07/2024", EVENT_100, [], None, 2026) is None


# Audit 2026-12 (M10): the reader against the official Lenex results of 18 public meets.


def _read(monkeypatch, *lines):
    """The whole reader on one page of text, as pypdf extracts it."""
    from app.domain import splash_pdf

    page = "\n".join(["Splash Meet Manager, 11.85476 Registered to Exemplo", "Torneio de Inverno Exemplo", "Leiria, 4 - 6/12/2026", *lines])
    monkeypatch.setattr(splash_pdf, "extract_pages", lambda data: [page])
    return splash_pdf.parse_splash_pdf(b"%PDF-")


def _swimmers(parsed):
    return {(a.name, a.birth_year): [(r.distance_m, r.time_s) for r in a.results] for club in parsed.meet.clubs for a in club.athletes}


def test_a_long_club_name_glued_to_the_time_keeps_the_time():
    # "…Ponta Delgada2:25.25 421 30.37 …" was read as 30.37 s for 200 m medley.
    person, result = _result_line(
        "15. Afonso Exemplo, MODELO 11 Clube Demo de Ponta Delgada2:25.25 421 30.37 38.03 40.40 36.45",
        {**EVENT_100, "dist": 200, "stroke": "im"},
        [50, 100, 150, 200],
        None,
        2026,
    )
    assert (person.club, result.time_s) == ("Clube Demo de Ponta Delgada", 145.25)
    assert [(s.at_m, s.time_s) for s in result.splits] == [(50, 30.37), (100, 68.4), (150, 108.8)]


def test_a_time_no_one_can_swim_is_not_taken():
    # A points column read as the time (24,00 for 100 m) is not a swim.
    assert _result_line("2. Ana Demo, EXEMPLO 95 Clube Demo 24,00 415", EVENT_100, [], None, 2026) is None


def test_an_age_column_is_not_a_year_of_birth(monkeypatch):
    # "Lugar Nome Idade Clube": 14 is the age. Read as 2014, nobody born in 2013 was matched, and a
    # namesake born in 2014 in another club was.
    parsed = _read(
        monkeypatch,
        "Prova 1 Masc., 50m Bruços 13 anos e mais velhos",
        "20/12/2026 - 9:30 Resultados",
        "Lugar Nome IdadeClube Tempo final Pontos",
        "1. Rui Exemplo DEMO 14 Clube Demo 38.05 281",
    )
    assert _swimmers(parsed) == {("Rui Exemplo Demo", None): [(50, 38.05)]}
    parsed = _read(
        monkeypatch,
        "Prova 1 Masc., 50m Bruços",
        "20/12/2026 - 9:30 Resultados",
        "Lugar Ano Tempo final Pts",
        "1. Rui Exemplo, DEMO 13 Clube Demo 38.05 281",
    )
    assert _swimmers(parsed) == {("Rui Exemplo Demo", 2013): [(50, 38.05)]}


def test_two_swimmers_who_share_surname_initial_and_year_stay_two(monkeypatch):
    # Twins in one club ("EXEMPLO, Ana 12" / "EXEMPLO, Alice 12") were one person: Ana's time went to "Alice"
    # and Alice's own swim was dropped as a repeat.
    parsed = _read(
        monkeypatch,
        "Event 212 Women, 100m Freestyle Open",
        "18/12/2026 - 12:00 Results",
        "Rank YB Time Pts",
        "1. EXEMPLO, Ana 14 Clube Demo 1:04.10 474",
        "11. EXEMPLO, Alice 14 Clube Demo 1:11.70 338",
        "Event 213 Women, 50m Freestyle Open",
        "18/12/2026 - 12:30 Results",
        "Rank YB Time Pts",
        "3. EXEMPLO, A. 14 Clube Demo 30.10 500",
    )
    assert _swimmers(parsed) == {
        ("Ana Exemplo", 2014): [(100, 64.1)],
        ("Alice Exemplo", 2014): [(100, 71.7)],
        ("A. Exemplo", 2014): [(50, 30.1)],  # fits both of them: given to neither
    }
    # An initial that fits one swimmer is that swimmer.
    parsed = _read(
        monkeypatch,
        "Prova 1 Masc., 50m Livres",
        "04/12/2026 - 9:30 Resultados",
        "Lugar Ano Tempo final Pts",
        "1. MODELO, F. 12 Clube Demo 28.10 400",
        "Prova 2 Masc., 100m Livres",
        "04/12/2026 - 10:30 Resultados",
        "Lugar Ano Tempo final Pts",
        "1. MODELO, Francisco 12 Clube Demo 1:01.00 400",
    )
    assert _swimmers(parsed) == {("Francisco Modelo", 2012): [(50, 28.1), (100, 61.0)]}


def test_laps_under_a_line_not_read_are_not_given_to_the_swimmer_above(monkeypatch):
    # Lithuania 12/2026: a surname like "DEMOŽYTĖ" is not read (letters outside Latin-1), and the laps printed
    # under it were added to the swimmer above.
    parsed = _read(
        monkeypatch,
        "Prova 1 Femin., 200m Livres",
        "04/12/2026 - 9:30 Resultados",
        "Lugar Ano Tempo final Pts",
        "6. Ana, EXEMPLO 10 Clube Demo 2:05.90 657",
        "50m: 29.80 29.80 100m: 1:01.10 31.30 150m: 1:33.50 32.40 200m: 2:05.90 32.40",
        "7. Vytė, DEMOŽYTĖ 07 Clube Demo 2:06.10 653",
        "50m: 29.40 29.40 100m: 1:01.00 31.60 150m: 1:33.10 32.10 200m: 2:06.10 33.00",
    )
    (swimmer,) = parsed.meet.clubs[0].athletes
    assert [(s.at_m, s.time_s) for s in swimmer.results[0].splits] == [(50, 29.8), (100, 61.1), (150, 93.5)]


def test_a_long_surname_glued_to_the_year_is_still_read():
    # "…, DEMONSTRACAO15 Clube Demo 3:02.30 …": about 1 in 20 lines of the Portuguese meets.
    person, result = _result_line(
        "7. Sofia Exemplo, DEMONSTRACAO15 Clube Demo - VOID 3:02.30 216 42.60 46.40 48.10 45.20",
        {**EVENT_100, "dist": 200},
        [50, 100, 150, 200],
        None,
        2026,
    )
    assert (person.first, person.last, person.year, person.club, result.time_s) == ("Sofia Exemplo", "Demonstracao", 2015, "Clube Demo - VOID", 182.3)


def test_a_disqualified_swim_is_not_a_result():
    # Angola 12/2026 prints the time of a disqualified swim: "DSQ E." was read as a first name and the swim kept.
    assert _result_line("DSQ E., EXEMPLO 19 Clube Demo 1:19.30 37.90 41.40", EVENT_100, [50, 100], None, 2026) is None
    assert _result_line("DSQMaria Demo EXEMPLO 13 Clube Demo 1:19.20", EVENT_100, [], None, 2026) is None
    assert _result_line("DNS Rui Demo, EXEMPLO 76 900008 Clube Demo - -", EVENT_100, [], None, 2026) is None


def test_live_results_join_the_lists_of_one_swimmer_and_keep_twins_apart(monkeypatch):
    # Following a meet reads one PDF per event: "A." in the 200 m list (14 swimmers in the corpus) is still the
    # "Ana Rita" of the 50 m list; twins Ana and Alice stay two.
    from app.domain.live_results import merge_meets

    fifty = _read(
        monkeypatch,
        "Prova 1 Femin., 50m Livres",
        "04/12/2026 - 9:30 Resultados",
        "Lugar Ano Tempo final Pts",
        "1. Ana Rita, MODELO 11 Clube Demo 29.10 500",
        "2. Ana, EXEMPLO 11 Clube Demo 29.50 480",
    ).meet
    two_hundred = _read(
        monkeypatch,
        "Prova 14 Femin., 200m Livres",
        "05/12/2026 - 9:30 Resultados",
        "Lugar Ano Tempo final Pts",
        "1. A., MODELO 11 Clube Demo 2:20.10 500",
        "2. Alice, EXEMPLO 11 Clube Demo 2:21.50 480",
    ).meet
    merged = merge_meets([fifty, two_hundred])
    swims = {a.name: sorted((r.distance_m, r.time_s) for r in a.results) for club in merged.clubs for a in club.athletes}
    assert swims == {
        "Ana Rita Modelo": [(50, 29.1), (200, 140.1)],
        "Ana Exemplo": [(50, 29.5)],
        "Alice Exemplo": [(200, 141.5)],
    }
