"""Property tests for the times the API reads (audit F7): Lenex, the meet PDFs, the AI reader and SwimRankings.

Each rule must hold for thousands of generated times, not only for the examples in the reader tests. A fixed seed
keeps every run identical, and a failure names the input that broke the rule. No new dependency: the same approach as
apps/web/src/lib/tempos.property.test.ts.
"""

import random
import string

from app.domain import lenex_import, meet_files_ai, splash_pdf, swimrankings
from app.domain.lenex import parse_reaction, parse_swimtime

RUNS = 5000
READERS = {
    "splash_pdf": splash_pdf._seconds,
    "swimrankings": swimrankings._seconds,
    "meet_files_ai": meet_files_ai._seconds,
}
CLOCKS = {"lenex_import": lenex_import._clock, "swimrankings": swimrankings._clock}


def _time(rng: random.Random, max_minutes: int = 59) -> tuple[int, int, int]:
    return rng.randint(0, max_minutes), rng.randint(0, 59), rng.randint(0, 99)


def _printed(rng: random.Random, mm: int, ss: int, cc: int) -> str:
    """The ways a results sheet prints a time: 1:02.34, 1:02,34, 62.34 under the minute only as 59.99 at most."""
    comma = rng.choice([".", ","])
    if mm:
        return f"{mm}:{ss:02d}{comma}{cc:02d}"
    return f"{ss}{comma}{cc:02d}"


def test_the_clock_of_any_time_gives_back_its_minutes_seconds_and_hundredths():
    rng = random.Random(20261229)
    for _ in range(RUNS):
        mm, ss, cc = _time(rng, 99)
        seconds = mm * 60 + ss + cc / 100
        for name, clock in CLOCKS.items():
            assert clock(seconds) == {"mm": mm, "ss": ss, "cc": cc}, (name, mm, ss, cc)
            # Through the stored row and back, as lenex_import compares results.
            row = type("Row", (), clock(seconds))
            assert clock(lenex_import._seconds_of(row)) == {"mm": mm, "ss": ss, "cc": cc}, (name, mm, ss, cc)


def test_every_reader_reads_a_printed_time_as_the_same_time():
    rng = random.Random(4)
    for _ in range(RUNS):
        mm, ss, cc = _time(rng, 59)
        if (mm, ss, cc) == (0, 0, 0):
            continue
        text = _printed(rng, mm, ss, cc)
        for name, read in READERS.items():
            seconds = read(text)
            assert seconds is not None, (name, text)
            assert lenex_import._clock(seconds) == {"mm": mm, "ss": ss, "cc": cc}, (name, text, seconds)


def test_a_lenex_swimtime_is_read_to_the_hundredth_and_a_zero_or_bad_one_is_no_time():
    rng = random.Random(77)
    for _ in range(RUNS):
        hours, minutes, seconds, hundredths = rng.randint(0, 2), rng.randint(0, 59), rng.randint(0, 59), rng.randint(0, 99)
        text = f"{hours:02d}:{minutes:02d}:{seconds:02d}.{hundredths:02d}"
        value = parse_swimtime(text)
        total_cs = ((hours * 60 + minutes) * 60 + seconds) * 100 + hundredths
        if total_cs == 0:
            assert value is None, text
            continue
        assert value is not None and round(value * 100) == total_cs, (text, value)
        assert lenex_import._clock(value) == {"mm": hours * 60 + minutes, "ss": seconds, "cc": hundredths}, text
    for text in (None, "", "NT", "00:00:00.00", "1:02.34", "00:01:02.3", "00:01:62.34x", "-0:00:01.00"):
        assert parse_swimtime(text) is None, text


def test_a_lenex_reaction_time_is_hundredths_under_two_seconds_and_a_false_start_is_none():
    rng = random.Random(31)
    for _ in range(RUNS):
        hundredths = rng.randint(0, 9999)
        sign = rng.choice(["", "+", "-"])
        value = parse_reaction(f"{sign}{hundredths}")
        if sign == "-" or not 0 < hundredths < 200:
            assert value is None, (sign, hundredths, value)
        else:
            assert value == hundredths / 100, (sign, hundredths, value)
    for text, expected in (("+0", None), ("0", None), ("+1", 0.01), ("+199", 1.99), ("+200", None), ("-1", None), ("+68", 0.68)):
        assert parse_reaction(text) == expected, text


def test_text_that_is_not_a_time_never_breaks_the_readers_that_take_any_text():
    rng = random.Random(99)
    alphabet = string.digits + ":.,+-' \t\"abcxyzé"
    for _ in range(RUNS):
        text = "".join(rng.choice(alphabet) for _ in range(rng.randint(0, 14)))
        assert parse_swimtime(text) is None or parse_swimtime(text) > 0, text
        reaction = parse_reaction(text)
        assert reaction is None or 0 < reaction < 2, text
        seconds = meet_files_ai._seconds(text)
        assert seconds is None or 0 <= seconds < 100 * 60, text
