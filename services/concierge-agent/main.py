"""Entrypoint: `uvicorn main:app --host 0.0.0.0 --port 8001` (run from services/concierge-agent)."""
from concierge.app import app  # noqa: F401

if __name__ == "__main__":
    import uvicorn

    uvicorn.run("main:app", host="0.0.0.0", port=8001, reload=False)
