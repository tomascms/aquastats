import pytest
from fastapi import HTTPException

from app.domain.commands import _precision_cs


@pytest.mark.parametrize("value,expected", [(None, 1), (1, 1), (10, 10), (100, 100), ("10", 10)])
def test_precision_cs_accepts_only_known_values(value, expected):
    assert _precision_cs(value) == expected


@pytest.mark.parametrize("value", [0, 5, 1000, -1, "x", 1.5, True, []])
def test_precision_cs_rejects_the_rest(value):
    with pytest.raises(HTTPException) as err:
        _precision_cs(value)
    assert err.value.status_code == 400 and err.value.detail == "Tempo inválido."
