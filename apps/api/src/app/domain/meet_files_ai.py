"""Start lists / programmes / results in any layout, read with our own AI (apps/ai-worker).

Used when the SPLASH parser can't read the file or doesn't find any of our swimmers. Only the lines
that mention one of our swimmers (first given name and last surname) go to the model, each with the
event, date and heat it sits under, so a 50-page programme is a few dozen lines. Every time the model
returns must be printed in its own line, and so must the name it read (as one run of words): a sibling or a
word from the club name never gets someone else's time. Athletes are then matched as usual (name + year).
"""

from __future__ import annotations

import hashlib
import logging
import re
import time
import unicodedata
from concurrent.futures import ThreadPoolExecutor

import httpx

from ..core import usage
from ..core.config import get_settings
from .lenex import LenexAthlete, LenexClub, LenexEntry, LenexMeet, LenexResult, normalize_name
from .meet_rules_ai import _json_schema
from .models import Athlete

log = logging.getLogger(__name__)

MAX_LINES = 240
BATCH = 12
TIME = r"(?:\d{1,2}:)?\d{1,2}[.,]\d{2}"
STROKES = {"free", "back", "breast", "fly", "im"}

EVENT_LINE = re.compile(
    r"^(?:Prova|Event|Evento|Prueba|[ÉE]preuve|Wettkampf|Gara)\b|\b\d{2,4}\s*m\b.*\b(?:livres?|costas|bru[cç]os|mariposa|estilos|free|back|breast|fly|medley|IM|libre|espalda|braza|nage)\b",
    re.IGNORECASE,
)
HEAT_LINE = re.compile(r"^(?:S[ée]rie|Serie|Heat|Manche|Lauf|Batteria|Final\s+[AB])\b", re.IGNORECASE)
RECORD_LINE = re.compile(r"^(?:Recorde?s?|Records?|RN|RC|RR|T\.?L\.?P|Meeting Record|Tempo limite)\b", re.IGNORECASE)
DATE_LINE = re.compile(r"\b\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4}\b")
# Stroke words an event header may print, per stroke (PT, EN, ES, FR, DE, IT), folded as in _words.
STROKE_WORDS = {
    "free": {"livres", "livre", "free", "freestyle", "libre", "libres", "freistil", "libero", "crawl"},
    "back": {"costas", "back", "backstroke", "espalda", "dos", "rucken", "ruecken", "dorso"},
    "breast": {"brucos", "breast", "breaststroke", "braza", "brasse", "brust", "rana"},
    "fly": {"mariposa", "butterfly", "fly", "papillon", "schmetterling", "delfin", "farfalla"},
    "im": {"estilos", "medley", "im", "individual", "nages", "lagen", "misti"},
}

PROMPT = """You read swimming start lists, programmes and results (any software, country or language).
Each input line is: [index] EVENT: <event header> | DATE: <date/session line> | HEAT: <heat line> | LINE: <the swimmer's line>.
Return one row per swimmer LINE that is an individual swim (skip relays, records, headers, officials).
- fullName: the swimmer's full name exactly as printed in LINE, including the comma and capitals (e.g. "Ines Exemplo, MODELO" or "MODELO, Ines Exemplo").
- birthYear: 4-digit year of birth (a 2-digit "08" means 2008, "96" means 1996); null if not printed.
- club: club or team as printed (it may be a country or a selection).
- eventNumber, distance (metres), stroke ("free","back","breast","fly","im"), gender ("M","F" or null), round ("heat" or "final"), date (YYYY-MM-DD): from the EVENT/DATE/HEAT context.
- heat, lane: numbers if printed in their own column; null otherwise. A leading "16." on a results line is the place, never the lane.
- entryTime: the entry/seed time exactly as printed (e.g. "1:05.32"), null if none or NT.
- time: the swum/final time exactly as printed in a results list, null in a start list.
- place: finishing position in results (the leading "N." of the line), null otherwise.
- lineIndex: the [index] of the line.
Copy times character by character; never compute or invent one."""

SCHEMA = {
    "type": "OBJECT",
    "properties": {
        "rows": {
            "type": "ARRAY",
            "items": {
                "type": "OBJECT",
                "properties": {
                    "lineIndex": {"type": "INTEGER"},
                    "fullName": {"type": "STRING"},
                    "birthYear": {"type": "INTEGER", "nullable": True},
                    "club": {"type": "STRING", "nullable": True},
                    "eventNumber": {"type": "INTEGER", "nullable": True},
                    "distance": {"type": "INTEGER", "nullable": True},
                    "stroke": {"type": "STRING", "nullable": True},
                    "gender": {"type": "STRING", "nullable": True},
                    "round": {"type": "STRING", "nullable": True},
                    "date": {"type": "STRING", "nullable": True},
                    "heat": {"type": "INTEGER", "nullable": True},
                    "lane": {"type": "INTEGER", "nullable": True},
                    "entryTime": {"type": "STRING", "nullable": True},
                    "time": {"type": "STRING", "nullable": True},
                    "place": {"type": "INTEGER", "nullable": True},
                },
                "required": ["lineIndex", "fullName"],
            },
        }
    },
    "required": ["rows"],
}


def looks_like_meet_file(pages: list[str]) -> bool:
    """Many swim times plus heat/lane/place vocabulary: a start list or results, not a regulation."""
    text = "\n".join(pages)
    times = len(re.findall(rf"(?<![\d:.,]){TIME}(?![\d.,])", text))
    return times >= 30 and re.search(r"S[ée]rie|Heat|Pista|Lane|Lugar|Place|Rank|Manche|Calle", text, re.IGNORECASE) is not None


def file_kind(pages: list[str]) -> str:
    """ "results" when the file reports swum times (results wording), else "entries"."""
    text = "\n".join(pages)
    if re.search(r"\b(?:Resultados|Results|R[ée]sultats|Ergebnisse|Risultati|Classifica[cç][aã]o)\b", text, re.IGNORECASE):
        return "results"
    return "entries"


def _fold(text: str) -> str:
    return normalize_name(text).replace(" ", "")


def _words(text: str) -> list[str]:
    """Lowercase ASCII words and numbers, in order ("SILVA, Inês 2008" → silva, ines, 2008)."""
    text = unicodedata.normalize("NFKD", text or "").encode("ascii", "ignore").decode().lower()
    return re.findall(r"[a-z]+|\d+", text)


def _names_in(line: str, keys: list[tuple[str, str]]) -> set[tuple[str, str]]:
    """Which of our swimmers the line names: first and last name in the same run of words between numbers
    ("1. SILVA COSTA, Ana 2008 CN São Pedro 1:05.32": the name is one run, the club another)."""
    runs: list[set[str]] = [set()]
    for word in _words(line):
        if word.isdigit():
            runs.append(set())
        else:
            runs[-1].add(word)
    return {(first, last) for first, last in keys if any(first in run and last in run for run in runs)}


def _printed_name(full_name: str, line: str) -> bool:
    """The name the model read is printed in the line as one run of words (in any order: "SILVA, Ana" = "Ana Silva")."""
    name = sorted(word for word in _words(full_name) if not word.isdigit())
    words = _words(line)
    size = len(name)
    return size >= 2 and any(sorted(words[i : i + size]) == name for i in range(len(words) - size + 1))


def _event_printed(distance: int, stroke: str, tagged: str) -> bool:
    """When the event header prints a distance or a stroke, the model's must be one of those printed."""
    header = tagged.split(" | DATE:", 1)[0]
    distances = {int(value) for value in re.findall(r"(?<!\d)(\d{2,4})\s*m(?![a-z])", header, re.IGNORECASE)}
    if distances and distance not in distances:
        return False
    words = set(_words(header))
    printed = {name for name, names in STROKE_WORDS.items() if words & names}
    return not printed or stroke in printed


def _name_keys(athletes: list[Athlete]) -> list[tuple[str, str]]:
    """(first given name, last surname) per swimmer: both must be in a line for it to be sent."""
    keys = []
    for athlete in athletes:
        parts = normalize_name(athlete.name).split()
        if len(parts) >= 2:
            keys.append((parts[0], parts[-1]))
    return keys


def candidate_lines(pages: list[str], athletes: list[Athlete]) -> list[tuple[str, str]]:
    """(context-tagged line, raw line) for every line that names exactly one of our swimmers.

    A line naming two of them (a relay, or a line made to confuse the reader) is left out: whose time it is
    cannot be told from the line."""
    wanted = _name_keys(athletes)
    event = date = heat = ""
    out: list[tuple[str, str]] = []
    for page in pages:
        for raw in page.splitlines():
            line = " ".join(raw.split())
            if not line:
                continue
            if EVENT_LINE.search(line) and not re.search(TIME, line.split(" ", 3)[-1] if len(line.split()) > 3 else ""):
                event, heat = line[:120], ""
                continue
            if HEAT_LINE.match(line):
                heat = line[:60]
                continue
            if RECORD_LINE.match(line):
                continue
            if DATE_LINE.search(line) and len(line) < 80 and not re.search(r",\s*[A-ZÀ-Þ]", line):
                date = line[:80]
                continue
            if len(_names_in(line, wanted)) == 1 and re.search(TIME + "|NT", line):
                tagged = f"[{len(out)}] EVENT: {event} | DATE: {date} | HEAT: {heat} | LINE: {line}"
                out.append((tagged, line))
                if len(out) >= MAX_LINES:
                    return out
    return out


def _seconds(value: str | None) -> float | None:
    if not value or not re.fullmatch(TIME, value.strip()):
        return None
    value = value.strip().replace(",", ".")
    if ":" in value:
        minutes, rest = value.split(":", 1)
        return round(int(minutes) * 60 + float(rest), 2)
    return round(float(value), 2)


def _printed(value: str | None, line: str) -> bool:
    if not value:
        return False
    return value.strip().replace(",", ".") in line.replace(",", ".")


# The preview and the confirmation send the same file: the second reading is this one, so it costs nothing and what is
# saved is what the coach saw. Per instance, the newest ones; only complete readings.
_READINGS: dict[str, list[dict]] = {}
MAX_READINGS = 50


def read_meet(
    pages: list[str],
    athletes: list[Athlete],
    header: tuple[str, str, str, str] | None,
    course: str = "lcm",
    kind: str | None = None,
    deadline: float | None = None,
) -> LenexMeet | None:
    """`deadline` (time.monotonic()): no call starts or waits past it (the live run's budget). Spends the day's readings
    of the swimmers' team, one per batch: usage.AiBudgetSpent when they do not fit."""
    settings = get_settings()
    if not (settings.ai_worker_url and settings.ai_worker_key):
        return None
    lines = candidate_lines(pages, athletes)
    if not lines:
        return None
    kind = kind or file_kind(pages)
    key = hashlib.sha256("\n".join(tagged for tagged, _ in lines).encode()).hexdigest()
    if key in _READINGS:
        return _to_meet(_READINGS[key], lines, header, course, kind)
    # Small batches in parallel keep every call short; indexes are made global again afterwards.
    batches = [lines[i : i + BATCH] for i in range(0, len(lines), BATCH)]
    usage.spend_ai(athletes[0].team_id, len(batches))

    def ask(offset: int, batch: list[tuple[str, str]]) -> list | None:
        """None: this batch was not read."""
        left = 60.0 if deadline is None else min(60.0, deadline - time.monotonic())
        if left < 1:
            return None
        text = "\n".join(tagged.replace(f"[{offset + n}]", f"[{n}]", 1) for n, (tagged, _) in enumerate(batch))
        try:
            response = httpx.post(
                settings.ai_worker_url,
                json={"text": text, "system": PROMPT, "schema": {"name": "meet_rows", "schema": _json_schema(SCHEMA)}},
                headers={"x-aquastats-key": settings.ai_worker_key},
                timeout=left,
            )
            response.raise_for_status()
            rows = (response.json().get("data") or {}).get("rows") or []
        except (httpx.HTTPError, ValueError, AttributeError) as exc:
            log.warning("own meet reader failed: %s", type(exc).__name__)
            return None
        return [
            {**row, "lineIndex": offset + row["lineIndex"]}
            for row in rows
            if isinstance(row, dict) and isinstance(row.get("lineIndex"), int) and 0 <= row["lineIndex"] < len(batch)
        ]

    with ThreadPoolExecutor(max_workers=6) as pool:
        parts = list(pool.map(lambda item: ask(*item), [(i * BATCH, batch) for i, batch in enumerate(batches)]))
    rows = [row for part in parts for row in part or []]
    if rows and None not in parts:
        if len(_READINGS) >= MAX_READINGS:
            _READINGS.pop(next(iter(_READINGS)))
        _READINGS[key] = rows
    return _to_meet(rows, lines, header, course, kind) if rows else None


def _split_name(full: str) -> tuple[str, str]:
    """ "Ines Exemplo, MODELO" / "MODELO, Ines Exemplo" / "Ines Modelo" → (given names, surname).
    The capitalised part is the surname; without a comma the last word is."""
    full = " ".join(full.split())
    if "," in full:
        left, right = (part.strip() for part in full.split(",", 1))
        left_caps = left.upper() == left and any(c.isalpha() for c in left)
        right_caps = right.upper() == right and any(c.isalpha() for c in right)
        last, first = (left, right) if left_caps and not right_caps else (right, left)
        return first, " ".join(part.capitalize() for part in last.split())
    parts = full.split()
    return (" ".join(parts[:-1]), parts[-1]) if len(parts) >= 2 else ("", "")


def _to_meet(
    rows: list, lines: list[tuple[str, str]], header: tuple[str, str, str, str] | None, course: str = "lcm", kind: str = "entries"
) -> LenexMeet | None:
    clubs: dict[str, LenexClub] = {}
    people: dict[str, LenexAthlete] = {}
    dates: list[str] = []
    for row in rows:
        if not isinstance(row, dict):
            continue
        index = row.get("lineIndex")
        if not isinstance(index, int) or not 0 <= index < len(lines):
            continue
        tagged, source = lines[index]
        full_name = str(row.get("fullName") or "")
        first, last = _split_name(full_name)
        stroke, distance = row.get("stroke"), row.get("distance")
        # The name the model read must be printed in the swimmer's own line, and the event must be a known
        # individual event that agrees with the header printed above the line.
        if not first or not last or not _printed_name(full_name, source):
            continue
        if stroke not in STROKES or not isinstance(distance, int) or not _event_printed(distance, stroke, tagged):
            continue
        year = row.get("birthYear") if isinstance(row.get("birthYear"), int) and 1930 < row["birthYear"] < 2030 else None
        club_name = str(row.get("club") or "").strip() or "—"
        # The date printed above the swimmer's line wins over the model's reading of it.
        printed = re.search(r"DATE: [^|]*?\b(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})\b", tagged)
        if printed and 1990 < int(printed.group(3)) < 2100:
            date = f"{printed.group(3)}-{int(printed.group(2)):02d}-{int(printed.group(1)):02d}"
        else:
            raw_date = str(row.get("date") or "")[:10]
            date = raw_date if re.fullmatch(r"\d{4}-\d{2}-\d{2}", raw_date) else None
        if date:
            dates.append(date)
        round_ = "final" if row.get("round") == "final" else "heat"
        key = f"ai:{_fold(last)}|{_fold(first)[:1]}|{year}|{_fold(club_name)}"
        person = people.get(key)
        if person is None:
            club = clubs.setdefault(_fold(club_name), LenexClub(key=_fold(club_name), name=club_name, code=None, nation=None))
            gender = row.get("gender") if row.get("gender") in ("M", "F") else None
            person = LenexAthlete(key=key, first_name=first, last_name=last, birth_date=None, gender=gender, license=None, birth_year=year)
            people[key] = person
            club.athletes.append(person)
        heat = row.get("heat") if isinstance(row.get("heat"), int) else None
        lane = row.get("lane") if isinstance(row.get("lane"), int) else None
        number = row.get("eventNumber") if isinstance(row.get("eventNumber"), int) else None
        # A time is only kept if it is printed, character for character, in the swimmer's line; whether
        # it is a result or an entry time is decided by the file, not by the model.
        printed_time = row.get("time") if _printed(row.get("time"), source) else None
        printed_entry = row.get("entryTime") if _printed(row.get("entryTime"), source) else None
        swum = _seconds(printed_time or printed_entry) if kind == "results" else None
        entry = None if kind == "results" else _seconds(printed_entry or printed_time)
        if swum:
            if not any((r.stroke, r.distance_m, r.round) == (stroke, distance, round_) for r in person.results):
                place = row.get("place") if isinstance(row.get("place"), int) and str(row["place"]) in _words(source) else None
                person.results.append(
                    LenexResult(
                        stroke=stroke, distance_m=distance, time_s=swum, reaction_s=None, splits=[], date=date,
                        heat=heat, lane=lane, event_number=number, round=round_, place=place,
                    )
                )
        elif not any((e.stroke, e.distance_m, e.round) == (stroke, distance, round_) for e in person.entries):
            person.entries.append(
                LenexEntry(
                    stroke=stroke, distance_m=distance, entry_time_s=entry, date=date, session_time=None,
                    event_number=number, heat=heat, lane=lane, round=round_,
                )
            )
    if not people:
        return None
    name, city, start, end = header or ("", "", "", "")
    start = start or (min(dates) if dates else "")
    end = end or (max(dates) if dates else start)
    if not start:
        return None
    return LenexMeet(name=name, city=city, course=course, start=start, end=end, clubs=list(clubs.values()))
