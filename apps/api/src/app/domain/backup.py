from __future__ import annotations

from datetime import datetime, timedelta

import httpx

from ..core.config import get_settings

KEEP_DAYS = 7
NEON_API = "https://console.neon.tech/api/v2"


class BackupError(Exception):
    pass


def backup_configured() -> bool:
    s = get_settings()
    return bool(s.neon_api_key and s.neon_project_id and s.neon_backup_parent)


def create_backup_branch(now: datetime, client: httpx.Client | None = None) -> dict:
    """Daily point-in-time copy of the production branch: no endpoints (no compute, 0 CU), auto-expires in 7 days."""
    s = get_settings()
    body = {"branch": {
        "parent_id": s.neon_backup_parent,
        "name": f"backup-{now:%Y%m%d}",
        "expires_at": (now + timedelta(days=KEEP_DAYS)).strftime("%Y-%m-%dT%H:%M:%SZ"),
    }}
    http = client or httpx.Client(timeout=20)
    try:
        resp = http.post(f"{NEON_API}/projects/{s.neon_project_id}/branches", json=body,
                         headers={"Authorization": f"Bearer {s.neon_api_key}"})
    except httpx.HTTPError as exc:
        raise BackupError("neon unreachable") from exc
    finally:
        if client is None:
            http.close()
    if resp.status_code >= 300:
        raise BackupError(f"neon {resp.status_code}")  # never echo the response body
    try:
        return resp.json()
    except ValueError as exc:
        raise BackupError("neon bad response") from exc
