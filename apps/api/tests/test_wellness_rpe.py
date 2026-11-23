from app.domain.commands import _parse_wellness


def test_session_rpe_is_kept_within_cr10_and_alone_is_enough():
    out = _parse_wellness([
        {"date": "2026-10-10", "rpe": 7},
        {"date": "2026-10-11", "rpe": 0},
        {"date": "2026-10-12", "rpe": 11, "sleepHours": 8},
        {"date": "2026-10-13", "rpe": "x"},
    ])
    by_day = {entry["date"]: entry for entry in out}
    assert by_day["2026-10-10"]["rpe"] == 7
    assert by_day["2026-10-11"]["rpe"] == 0
    assert by_day["2026-10-12"]["rpe"] is None and by_day["2026-10-12"]["sleepHours"] == 8
    assert "2026-10-13" not in by_day


def test_gym_when_is_kept_only_with_a_gym_session_and_a_known_value():
    out = _parse_wellness([
        {"date": "2026-11-01", "gym": "strength", "gymWhen": "before"},
        {"date": "2026-11-02", "gym": "mobility", "gymWhen": "after"},
        {"date": "2026-11-03", "gym": "explosive", "gymWhen": "during"},
        {"date": "2026-11-04", "gym": "strength"},
        {"date": "2026-11-05", "gymWhen": "before", "sleepHours": 7},
        {"date": "2026-11-06", "gymWhen": "after"},
    ])
    by_day = {entry["date"]: entry for entry in out}
    assert by_day["2026-11-01"]["gymWhen"] == "before"
    assert by_day["2026-11-02"]["gymWhen"] == "after"
    assert by_day["2026-11-03"]["gymWhen"] is None and by_day["2026-11-03"]["gym"] == "explosive"
    assert by_day["2026-11-04"]["gymWhen"] is None
    assert by_day["2026-11-05"]["gymWhen"] is None and by_day["2026-11-05"]["gym"] is None
    assert "2026-11-06" not in by_day


def test_gym_and_gym_when_of_another_type_are_dropped_not_a_500():
    out = _parse_wellness([
        {"date": "2026-11-01", "gym": ["strength"], "sleepHours": 7},
        {"date": "2026-11-02", "gym": {"type": "strength"}, "gymWhen": "before", "sleepHours": 7},
        {"date": "2026-11-03", "gym": "strength", "gymWhen": ["before"]},
        {"date": "2026-11-04", "gym": "strength", "gymWhen": {"when": "after"}},
    ])
    by_day = {entry["date"]: entry for entry in out}
    assert by_day["2026-11-01"]["gym"] is None
    assert by_day["2026-11-02"]["gym"] is None and by_day["2026-11-02"]["gymWhen"] is None
    assert by_day["2026-11-03"]["gym"] == "strength" and by_day["2026-11-03"]["gymWhen"] is None
    assert by_day["2026-11-04"]["gymWhen"] is None
