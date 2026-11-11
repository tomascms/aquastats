# Vercel entrypoint: the platform looks for a FastAPI instance named `app` in index.py. The code lives in src/
# (the Dockerfile sets PYTHONPATH=/app/src for the same reason).
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent / "src"))

from app.main import app  # noqa: E402,F401
