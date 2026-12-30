from types import SimpleNamespace

import pytest

from app.domain import live_results
from app.domain.live_results import live_files
from app.domain.models import Competition


def test_slow_site_imports_nothing_and_is_retried_later(monkeypatch):
    index = b'<a href="ResultList_1.pdf">1</a><a href="ResultList_2.pdf">2</a>'
    fetched = []
    monkeypatch.setattr(live_results, "RUN_BUDGET_S", -1.0)  # budget already spent after the index
    monkeypatch.setattr(live_results, "_fetch", lambda _client, url, _deadline: fetched.append(url) or index)
    monkeypatch.setattr(live_results, "process_lenex", lambda *a, **k: (_ for _ in ()).throw(AssertionError("partial import")))
    row = Competition(extra={"live": {"url": "https://live.swimrankings.net/1/"}})
    out = live_results.sync(SimpleNamespace(flush=lambda: None, scalar=lambda _q: 1, scalars=lambda _q: []), {}, row, None, force=True)
    assert out == {"imported": 0, "status": "slow"}
    assert fetched == ["https://live.swimrankings.net/1/"]  # only the index; no meet file was read


def test_meet_already_being_followed_is_skipped_not_waited_for(monkeypatch):
    monkeypatch.setattr(live_results, "_fetch", lambda *_: (_ for _ in ()).throw(AssertionError("fetched while locked")))
    row = Competition(extra={"live": {"url": "https://live.swimrankings.net/1/", "status": "following"}})
    # SKIP LOCKED returns nothing while another request holds the row.
    out = live_results.sync(SimpleNamespace(flush=lambda: None, scalar=lambda _q: None), {}, row, None, force=True)
    assert out == {"imported": 0, "status": "following"}


def test_live_files_whatever_the_organiser_calls_them():
    index = '<a href="RESULTADOS.lxf">a</a><a href="ENTRY LIST.pdf">b</a><a href="StartList_2.pdf">c</a><a href="ResultList_2.pdf">d</a>'
    assert live_files(index) == ["RESULTADOS.lxf", "StartList_2.pdf", "ResultList_2.pdf"]
    # No per-event lists: the full results PDF is followed instead.
    assert live_files('<a href="RESULTADOS COMPLETOS.pdf">r</a><a href="HORARIO.pdf">h</a>') == ["RESULTADOS COMPLETOS.pdf"]


def test_unknown_layout_naming_our_swimmer_goes_to_the_ai_reader(monkeypatch):
    from app.domain import meet_files_ai, splash_pdf

    asked = []
    monkeypatch.setattr(splash_pdf, "parse_splash_pdf", lambda _d: (_ for _ in ()).throw(live_results.LenexError("x")))
    monkeypatch.setattr(live_results, "parse_splash_pdf", splash_pdf.parse_splash_pdf)
    monkeypatch.setattr(splash_pdf, "extract_pages", lambda _d: ["Resultados\n4. Tomas SOUSA Vitoria 34.48"])
    monkeypatch.setattr(meet_files_ai, "read_meet", lambda pages, athletes, header, course, kind=None, deadline=None: asked.append(course) or "AI meet")
    assert live_results._read_file("ResultList_9.pdf", b"%PDF", [object()], "scm") == "AI meet"
    assert asked == ["scm"]


def test_a_site_trickling_bytes_cannot_hold_the_run_past_its_deadline(monkeypatch):
    """Audit 2026-12 (A-04): httpx's timeout is per operation, so a site sending one byte every few seconds never
    tripped it and one download held the function until the platform's 300 s limit (instead of the 25 s budget),
    on a busy meet day or on purpose. The run's deadline now bounds the whole download."""
    import http.server
    import threading
    import time

    import httpx

    class Trickle(http.server.BaseHTTPRequestHandler):
        def do_GET(self):
            self.send_response(200)
            self.send_header("Content-Length", "100000")
            self.end_headers()
            try:
                for _ in range(1000):
                    self.wfile.write(b"x")
                    self.wfile.flush()
                    time.sleep(0.2)
            except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
                pass

        def log_message(self, *_args):
            pass

    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Trickle)
    server.daemon_threads = True
    threading.Thread(target=server.serve_forever, daemon=True).start()
    monkeypatch.setattr(live_results, "assert_safe_url", lambda *_a, **_k: None)  # a local stand-in for the slow site
    try:
        start = time.monotonic()
        with httpx.Client() as client, pytest.raises(live_results._OutOfTime):
            live_results._fetch(client, f"http://127.0.0.1:{server.server_port}/ResultList_1.pdf", start + 1.0)
        assert time.monotonic() - start < 3.0
    finally:
        server.shutdown()
        server.server_close()



@pytest.mark.parametrize("stalls_at", [1, 2])  # the index, then the first meet file
def test_running_out_of_time_in_any_download_imports_nothing(monkeypatch, stalls_at):
    index = b'<a href="ResultList_1.pdf">1</a><a href="ResultList_2.pdf">2</a>'
    calls = []

    def fetch(_client, url, _deadline):
        calls.append(url)
        if len(calls) == stalls_at:
            raise live_results._OutOfTime()
        return index

    monkeypatch.setattr(live_results, "_fetch", fetch)
    monkeypatch.setattr(live_results, "process_lenex", lambda *a, **k: (_ for _ in ()).throw(AssertionError("partial import")))
    row = Competition(extra={"live": {"url": "https://live.swimrankings.net/1/", "status": "following"}})
    out = live_results.sync(SimpleNamespace(flush=lambda: None, scalar=lambda _q: 1, scalars=lambda _q: []), {}, row, None, force=True)
    assert out == {"imported": 0, "status": "slow"}
    assert len(calls) == stalls_at  # stopped at the download that ran out of time
    assert row.extra["live"]["status"] == "following"  # the meet keeps being followed; the next visit retries


def test_the_ai_reader_never_waits_past_the_runs_deadline(monkeypatch):
    """Audit 2026-12 (F4/F5): the live run's budget bounded the downloads but not the AI reading after them (60 s per
    call, files one after another), inside the run's transaction."""
    import time
    from types import SimpleNamespace
    from uuid import uuid4

    import httpx

    from app.domain import meet_files_ai
    from app.domain.models import Athlete

    timeouts: list[float] = []

    def answer(url, json, headers, timeout):
        timeouts.append(timeout)
        return httpx.Response(200, json={"data": {"rows": []}}, request=httpx.Request("POST", url))

    monkeypatch.setattr(meet_files_ai, "get_settings", lambda: SimpleNamespace(ai_worker_url="https://ai.test", ai_worker_key="k"))
    monkeypatch.setattr(meet_files_ai.httpx, "post", answer)
    ours = [Athlete(id=uuid4(), name="Ana Silva", date_of_birth=None, extra={})]
    page = "Resultados\nProva 1 - 100 m Livres\n1. SILVA, Ana 2008 CN 1:05.32"
    meet_files_ai.read_meet([page], ours, None, "lcm", deadline=time.monotonic() - 1)
    assert timeouts == []
    meet_files_ai.read_meet([page], ours, None, "lcm", deadline=time.monotonic() + 5)
    assert len(timeouts) == 1 and timeouts[0] <= 5


def test_a_site_that_stops_sending_at_the_deadline_is_slow_not_broken(monkeypatch):
    """Audit 2026-12 (A-04, rest): the last wait for bytes is cut to the time left, and its timeout came out as an
    httpx error instead of the deadline: the index then answered 502 "could not open" instead of "slow", and the
    trickle test above failed now and then (2 runs in 6 on Windows), whenever a byte came late."""
    import http.server
    import threading
    import time

    import httpx

    class Stall(http.server.BaseHTTPRequestHandler):
        def do_GET(self):
            self.send_response(200)
            self.send_header("Content-Length", "100")
            self.end_headers()
            self.wfile.write(b"x")
            self.wfile.flush()
            time.sleep(3)  # then nothing until after the deadline

        def log_message(self, *_args):
            pass

    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Stall)
    server.daemon_threads = True
    threading.Thread(target=server.serve_forever, daemon=True).start()
    monkeypatch.setattr(live_results, "assert_safe_url", lambda *_a, **_k: None)
    try:
        start = time.monotonic()
        with httpx.Client() as client, pytest.raises(live_results._OutOfTime):
            live_results._fetch(client, f"http://127.0.0.1:{server.server_port}/index.html", start + 1.0)
        assert time.monotonic() - start < 2.5
    finally:
        server.shutdown()
        server.server_close()
