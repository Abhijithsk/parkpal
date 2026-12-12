FROM python:3.12-slim-bookworm

COPY --from=ghcr.io/astral-sh/uv:0.5.18 /uv /usr/local/bin/uv

WORKDIR /app
ENV UV_COMPILE_BYTECODE=1 \
    PYTHONUNBUFFERED=1

COPY pyproject.toml ./
COPY . .
RUN uv sync --no-dev

CMD ["uv", "run", "python", "main.py"]
