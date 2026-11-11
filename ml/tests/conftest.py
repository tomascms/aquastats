import pytest

from aquastats_ml import seeds


@pytest.fixture
def guards_before_close(monkeypatch):
    """Dev e confirmação estão gastas desde 2026-11-11 (SPENT); estes testes exercitam as guardas que as protegiam
    antes, com o SPENT de então. Nenhum corre o benchmark sobre essas sementes (falha antes, nos dados ou na guarda)."""
    monkeypatch.setattr(seeds, "SPENT", {*range(2001, 2016), *range(4001, 4016), *range(6201, 6216)})
