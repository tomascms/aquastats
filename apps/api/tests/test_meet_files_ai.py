"""The AI reader of start lists and results: the model reads, the line printed in the PDF decides (A-05).

A time only goes to one of our swimmers when the name the model read is printed in that swimmer's own line:
siblings, a club named after someone, or a line made to confuse the model never move a time to another person.
"""

from datetime import date
from types import SimpleNamespace
from uuid import uuid4

import httpx

from app.domain import meet_files_ai
from app.domain.lenex_import import match_athlete
from app.domain.models import Athlete

ANA = Athlete(id=uuid4(), name="Ana Silva", date_of_birth=date(2008, 5, 2), extra={})
PEDRO = Athlete(id=uuid4(), name="Pedro Silva", date_of_birth=date(2008, 5, 2), extra={})
TEAM = [ANA, PEDRO]
HEADER = ("Torneio", "Lisboa", "2027-01-16", "2027-01-16")


def _read(page: str, rows: list[dict], monkeypatch, athletes=TEAM):
    """read_meet with the AI worker answering `rows` (indexes as sent), not the reading kept from the call before."""
    meet_files_ai._READINGS.clear()
    monkeypatch.setattr(meet_files_ai, "get_settings", lambda: SimpleNamespace(ai_worker_url="https://ai.test", ai_worker_key="k"))

    def answer(url, json, headers, timeout):
        return httpx.Response(200, json={"data": {"rows": rows}}, request=httpx.Request("POST", url))

    monkeypatch.setattr(meet_files_ai.httpx, "post", answer)
    return meet_files_ai.read_meet([page], athletes, HEADER, "lcm", kind="results")


def _owners(meet) -> dict[str, list[float]]:
    """Whose result each time becomes once matched to our team, as the import does."""
    owners: dict[str, list[float]] = {}
    for club in meet.clubs if meet else []:
        for person in club.athletes:
            athlete, _ = match_athlete(person, TEAM)
            if athlete and person.results:
                owners.setdefault(athlete.name, []).extend(result.time_s for result in person.results)
    return owners


def _row(name: str, **extra) -> dict:
    return {"lineIndex": 0, "fullName": name, "birthYear": 2008, "distance": 100, "stroke": "free", "time": "1:05.32", **extra}


PAGE = "Resultados\nProva 5 - 100 m Livres Femininos\n16/01/2027\n1. SILVA, Ana 2008 Clube Natação 1:05.32\n"


def test_the_name_read_must_be_printed_in_the_line(monkeypatch):
    # The model says "Pedro Silva" for Ana's line: same surname, same year (twins). Before, Pedro got her time.
    assert _owners(_read(PAGE, [_row("Pedro Silva")], monkeypatch)) == {}
    assert _owners(_read(PAGE, [_row("SILVA, Ana")], monkeypatch)) == {"Ana Silva": [65.32]}
    # Copied in another order: still the printed name.
    assert _owners(_read(PAGE, [_row("Ana Silva")], monkeypatch)) == {"Ana Silva": [65.32]}


def test_a_club_named_after_a_sibling_does_not_move_the_time(monkeypatch):
    page = PAGE.replace("Clube Natação", "CN São Pedro")
    assert _owners(_read(page, [_row("Pedro Silva")], monkeypatch)) == {}
    assert _owners(_read(page, [_row("SILVA, Ana")], monkeypatch)) == {"Ana Silva": [65.32]}


def test_a_line_naming_two_of_our_swimmers_is_not_read():
    crafted = PAGE.replace("1. SILVA, Ana 2008", "1. SILVA, Ana SILVA, Pedro 2008")
    assert meet_files_ai.candidate_lines([crafted], TEAM) == []
    assert len(meet_files_ai.candidate_lines([PAGE], TEAM)) == 1
    # A long name (four surnames) is still one name; a sibling's first name in the club is not a second one.
    long_name = PAGE.replace("SILVA, Ana", "SILVA COSTA FERREIRA SANTOS, Ana Maria")
    assert len(meet_files_ai.candidate_lines([long_name], TEAM)) == 1
    assert len(meet_files_ai.candidate_lines([PAGE.replace("Clube Natação", "CN São Pedro")], TEAM)) == 1


def test_the_event_must_agree_with_the_printed_header(monkeypatch):
    assert _owners(_read(PAGE, [_row("SILVA, Ana", distance=200)], monkeypatch)) == {}
    assert _owners(_read(PAGE, [_row("SILVA, Ana", stroke="back")], monkeypatch)) == {}
    # A header without the distance or the stroke leaves the model's reading as it is.
    bare = PAGE.replace("Prova 5 - 100 m Livres Femininos", "Prova 5 Femininos Juvenis")
    assert _owners(_read(bare, [_row("SILVA, Ana", stroke="back")], monkeypatch)) == {"Ana Silva": [65.32]}


def test_a_place_must_be_printed_in_the_line(monkeypatch):
    meet = _read(PAGE, [_row("SILVA, Ana", place=3)], monkeypatch)
    assert meet.clubs[0].athletes[0].results[0].place is None
    meet = _read(PAGE, [_row("SILVA, Ana", place=1)], monkeypatch)
    assert meet.clubs[0].athletes[0].results[0].place == 1


def test_a_time_not_printed_in_the_line_is_never_kept(monkeypatch):
    assert _owners(_read(PAGE, [_row("SILVA, Ana", time="1:04.99")], monkeypatch)) == {}
