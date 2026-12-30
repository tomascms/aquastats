"""Every error has one shape, {"detail": text, "requestId"}, and the OpenAPI contract says so (audit I-04)."""

import json

from fastapi.testclient import TestClient

from app.main import app

ORIGIN = {"Origin": "http://127.0.0.1:3000"}
MARKER = "valor-que-nao-volta-7f3a"


def test_the_contract_describes_the_error_the_api_sends():
    schema = TestClient(app).get("/openapi.json").json()
    text = json.dumps(schema)
    assert "HTTPValidationError" not in text
    assert '"ValidationError"' not in text
    assert schema["components"]["schemas"]["Erro"]["properties"]["detail"] == {"type": "string"}
    answers = [
        operation["responses"]["422"]
        for path in schema["paths"].values()
        for operation in path.values()
        if "422" in operation.get("responses", {})
    ]
    assert answers, "no operation documents a 422"
    for answer in answers:
        assert answer["content"]["application/json"]["schema"] == {"$ref": "#/components/schemas/Erro"}


def test_a_body_fastapi_refuses_answers_like_every_other_error_and_does_not_repeat_it():
    client = TestClient(app)
    for body in ([MARKER], {"route": ["/entrar"], "message": MARKER}):
        response = client.post("/api/v1/client-errors", json=body, headers=ORIGIN)
        assert response.status_code == 422, response.text
        assert response.json()["detail"] == "Dados inválidos."
        assert "requestId" in response.json()
        assert MARKER not in response.text


def test_bad_json_answers_the_same():
    response = TestClient(app).post(
        "/api/v1/client-errors", content=f'{{"message": "{MARKER}"', headers={**ORIGIN, "Content-Type": "application/json"}
    )
    assert response.status_code == 422, response.text
    assert response.json()["detail"] == "Dados inválidos."
    assert MARKER not in response.text
