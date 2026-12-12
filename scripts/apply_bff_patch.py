#!/usr/bin/env python3
"""Idempotently wires routers/concierge.py into services/bff/main.py (run from repo root)."""
from pathlib import Path

p = Path("services/bff/main.py")
src = p.read_text()
if "routers.concierge" in src:
    print("already wired")
    raise SystemExit(0)
snippet = "from routers.concierge import router as concierge_router\napp.include_router(concierge_router)\n\n"
lines = src.splitlines(keepends=True)
idx = next((i for i, l in enumerate(lines) if l.startswith("if __name__")), len(lines))
if idx == len(lines) and not src.endswith("\n"):
    lines[-1] += "\n"
lines.insert(idx, ("\n" if idx == len(lines) else "") + snippet)
p.write_text("".join(lines))
print("wired concierge router into", p)
