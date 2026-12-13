<div align="center">

# 🎢 ParkPal

**Live ride queues, virtual passes and food pickup for theme parks, with an AI concierge that can't put a child on a ride that isn't safe for them.**

![Python](https://img.shields.io/badge/Python-3.12-3776AB?logo=python&logoColor=white)
![FastAPI](https://img.shields.io/badge/FastAPI-BFF-009688?logo=fastapi&logoColor=white)
![React](https://img.shields.io/badge/React-18-61DAFB?logo=react&logoColor=black)
![TypeScript](https://img.shields.io/badge/TypeScript-5-3178C6?logo=typescript&logoColor=white)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-16-4169E1?logo=postgresql&logoColor=white)
![Redpanda](https://img.shields.io/badge/Redpanda-Kafka%20API-E2401B)
![LangGraph](https://img.shields.io/badge/LangGraph-Agent-1C3C3C)
![Docker](https://img.shields.io/badge/Docker-Compose-2496ED?logo=docker&logoColor=white)

</div>

---

## Table of contents

- [Overview](#overview)
- [Features](#features)
- [Architecture](#architecture)
- [Tech stack](#tech-stack)
- [Repository layout](#repository-layout)
- [Getting started](#getting-started)
- [Configuration](#configuration)
- [Demo walkthrough](#demo-walkthrough-rain-rebooking)
- [API overview](#api-overview)
- [Testing](#testing)
- [Observability](#observability)
- [Design decisions](#design-decisions)
- [Roadmap](#roadmap)

## Overview

ParkPal is a full-stack, event-driven platform for a theme park. Guests see live wait times, reserve **virtual-pass return slots** so they skip the physical queue, order food for pickup, and get real-time alerts. Park operators get an ops console to run the park, including a one-click **rain simulation**.

The headline feature is the **Park Concierge**, a LangGraph agent. When rain closes the outdoor rides, it rebooks affected families onto indoor alternatives automatically. Safety is never delegated to the LLM. A deterministic guardrail checks every height requirement, and a database trigger enforces the same rule as a last line of defence.

## Features

**For guests**
- 🕒 **Live wait times** for every ride, streamed from the event pipeline.
- 🎟️ **Virtual Pass** return-time slots with atomic, oversell-proof booking.
- 📱 **Digital passes** with signed QR tokens, verified by a simulated turnstile scanner.
- 🍔 **Food pickup**: browse menus, pay, and track an order from *placed* to *ready*.
- 👨‍👩‍👧 **Family and guest switching**, with per-guest height and rider or non-rider roles.
- 🔔 **Real-time alerts** (Server-Sent Events) for weather holds, ride pauses and order-ready notices.
- 🤖 **AI concierge** drawer for chat-based help and one-tap rain rebooking.

**For operators**
- 🛠️ **Park Ops console** to manage ride status and food-order progress.
- ⛈️ **One-click rain simulation** that puts outdoor rides on `weather_hold` and triggers the agent.

**Platform**
- Change-data-capture pipeline (Postgres → Debezium → Redpanda) driving alerts.
- Distributed tracing, metrics and dashboards out of the box.
- JSON-Schema event contracts shared across services.

## Architecture

```mermaid
flowchart LR
    subgraph Client
        WEB["React Web App<br/>Guest App · Park Ops"]
    end

    subgraph Services
        BFF["FastAPI BFF<br/>auth · rate limit · SSE"]
        SIM["ride-sim<br/>wait &amp; footfall events"]
        ALERT["alert-service<br/>CDC → alerts"]
        AGENT["concierge-agent<br/>LangGraph + guardrails"]
    end

    subgraph Data
        PG[("PostgreSQL 16")]
        REDIS[("Redis")]
        MONGO[("MongoDB")]
        RP{{"Redpanda<br/>(Kafka API)"}}
        DBZ["Debezium"]
    end

    WEB -- "REST + SSE" --> BFF
    BFF --> PG
    BFF <--> REDIS
    SIM -- "ride.wait.v1<br/>crowd.footfall.v1" --> RP
    RP -- "wait times" --> BFF
    PG -- "WAL" --> DBZ --> RP
    RP -- "CDC + alerts.outbound.v1" --> ALERT
    ALERT --> MONGO
    ALERT -- "pub/sub" --> REDIS
    BFF <-- "chat / rebook" --> AGENT
    AGENT -- "agent.actions.v1<br/>alerts.outbound.v1" --> RP
```

**How a rain event flows through the system**

1. An operator triggers `POST /admin/sim/rain`. Outdoor rides move to `weather_hold`, and the change is written to Postgres and Redis.
2. Debezium captures the row changes and publishes them to Redpanda.
3. `alert-service` consumes them and fans alerts out through Redis pub/sub to each guest's SSE stream.
4. The concierge agent loads the guest and ride context, runs the **height-safety guardrail**, plans a rebooking, executes it through the BFF, and publishes an audit event (`agent.actions.v1`) and a guest alert (`alerts.outbound.v1`).

The agent graph is `load_context → height_safety_guardrail → concierge_planner → execute_action → publish_audit_and_alert`.

## Tech stack

| Layer | Technology |
|---|---|
| **Frontend** | React 18, TypeScript, Vite, Tailwind CSS (served by Nginx in Docker) |
| **BFF / API** | Python 3.12, FastAPI, asyncpg, Redis (with a Lua script for atomic slot claims) |
| **Agent** | LangGraph, LangChain; Groq → Gemini → Anthropic provider chain, with a deterministic local fallback |
| **Streaming** | Redpanda (Kafka API), aiokafka, Debezium CDC |
| **Datastores** | PostgreSQL 16, Redis 7, MongoDB 7 |
| **Observability** | OpenTelemetry Collector, Prometheus, Grafana |
| **Tooling** | pnpm workspaces, uv, Docker Compose, pytest, Node test runner |

## Repository layout

```text
parkpal/
├─ apps/
│  └─ web/                  # React + Vite guest app and ops console
├─ packages/
│  └─ contracts/            # JSON-Schema event contracts + examples + tests
├─ services/
│  ├─ bff/                  # FastAPI backend-for-frontend (REST, SSE, auth, rate limiting)
│  ├─ ride-sim/             # Publishes simulated ride wait + crowd footfall events
│  ├─ alert-service/        # Consumes CDC/alert topics → Redis pub/sub + MongoDB
│  └─ concierge-agent/      # LangGraph agent with deterministic safety guardrails
├─ infra/
│  ├─ docker-compose.yml    # Postgres, Mongo, Redis, Redpanda, Debezium, OTel, Prometheus, Grafana
│  ├─ postgres/             # Schema, triggers, CDC publication, seed data
│  ├─ mongo/  debezium/  otel/  prometheus/  grafana/  redpanda/
├─ scripts/                 # setup-env, register-cdc, verify-cdc
├─ tests/                   # Concurrency, guardrail and end-to-end QA tests
├─ docker-compose.yml       # Root stack: Postgres + Redis + BFF + Web
└─ docker-compose.prod.yml  # Production-style stack
```

> See [`ARCHITECTURE.md`](ARCHITECTURE.md) for the original design brief. It also describes a planned Expo mobile shell and micro-frontends that are not yet part of this repository (see [Roadmap](#roadmap)).

## Getting started

### Prerequisites

| Tool | Version |
|---|---|
| Docker + Docker Compose | recent |
| Node.js | ≥ 20.6 (see `.nvmrc`) |
| pnpm | ≥ 9 |
| Python | ≥ 3.12 |
| [uv](https://docs.astral.sh/uv/) | latest |

### Option A: Quick start (BFF + Web in Docker)

The root `docker-compose.yml` brings up Postgres, Redis, the BFF and the web app.

```bash
git clone https://github.com/Abhijithsk/parkpal.git
cd parkpal
cp .env.example .env        # review the values first; they are placeholders

docker compose up --build
```

| Service | URL |
|---|---|
| Web app | http://localhost:8080 |
| BFF API + docs | http://localhost:8000 · http://localhost:8000/docs |
| Health check | http://localhost:8000/health |

### Option B: Full local stack (event pipeline + observability)

This runs the complete platform: Redpanda, Debezium CDC, MongoDB, OpenTelemetry, Prometheus and Grafana.

```bash
pnpm install
pnpm run setup              # creates .env from .env.example if missing
pnpm run up                 # starts the infra stack (docker compose)
pnpm run register-cdc       # registers the Debezium Postgres connector
pnpm run verify-cdc         # confirms change events are flowing
```

Then start the application services, each in its own terminal:

```bash
# 1. Backend-for-frontend  → http://localhost:8000
cd services/bff
uv sync
uv run uvicorn main:app --reload --port 8000

# 2. Simulated ride wait-time + footfall events
cd services/ride-sim
uv sync
uv run python main.py

# 3. Alert service (CDC → SSE alerts)
cd services/alert-service
uv run python main.py        # needs aiokafka, redis, motor (see pyproject.toml)

# 4. AI concierge agent  → http://localhost:8001
cd services/concierge-agent
pip install -e .
python main.py

# 5. Web app  → http://localhost:5173
cd apps/web
cp .env.example .env
npm install
npm run dev
```

**Local ports**

| Component | Host port |
|---|---|
| PostgreSQL | `5433` |
| Redis | `6380` |
| MongoDB | `27018` |
| Redpanda (Kafka) | `19092` |
| Redpanda Console | `8088` |
| Debezium Connect | `8083` |
| OTel Collector (gRPC / HTTP) | `4317` / `4318` |
| Prometheus | `9091` |
| Grafana | `3030` |

Useful stack commands: `pnpm run ps`, `pnpm run logs`, `pnpm run down`, and `pnpm run reset` (⚠️ also deletes volumes).

> **Note:** The root `.env.example` is tuned for the containerised stack (hostnames like `postgres` and `redis`). When running services on your host against `infra/docker-compose.yml`, use the host-port defaults above (for example `localhost:5433` for Postgres and `localhost:6380` for Redis) in your `.env`.

## Configuration

Copy `.env.example` to `.env`. Key variables:

| Variable | Purpose | Notes |
|---|---|---|
| `DATABASE_URL` | PostgreSQL connection string | |
| `REDIS_URL` | Redis connection string | |
| `JWT_SECRET` | Signs auth tokens | **Change in production**; use 32+ random bytes |
| `TURNSTILE_SECRET` | Signs QR pass tokens | **Change in production**; keep separate from `JWT_SECRET` |
| `JWT_TTL_SECONDS` | Token lifetime | default `86400` |
| `ENABLE_QUICK_LOGIN` | Enables one-click demo logins | Set to `false` in production |
| `GROQ_API_KEY` | LLM provider (first choice) | Optional |
| `GEMINI_API_KEY` | LLM provider (fallback) | Optional |
| `ANTHROPIC_API_KEY` | LLM provider (used if no Groq/Gemini key is set) | Optional |
| `LLM_VERIFY_SSL` | TLS verification for LLM calls | default `true` |

**No API key? No problem.** The concierge falls back to a deterministic local planner, so the full demo works offline.

The web app reads `VITE_MAYA_FAMILY_ID` from `apps/web/.env` (the seeded demo family's UUID, listed in `infra/postgres/init.sql`).

## Demo walkthrough: rain rebooking

The seed data includes the **Rao family**. **Maya (105 cm)** is too short for *Thunder Run* (120 cm minimum), so she's booked as a non-rider. *Space Dome* is indoors and fits her height.

1. Open the web app and choose the quick **Guest App** login.
2. Review live waits and the family's Thunder Run virtual pass.
3. In another tab, log in as **Park Ops** and click **Simulate Rain**.
4. Outdoor rides move to `weather_hold`, and the guest sees a live alert banner.
5. Open the concierge and click **Auto-Rebook for Rain**. It moves the family to an indoor, height-safe ride (*Space Dome*) and records an audit event.
6. Ask it to book Maya on Thunder Run. The guardrail **refuses**, and the LLM cannot override it.

Use `POST /admin/sim/reset` to return the park to its starting state.

## API overview

Interactive docs are served at `/docs` (Swagger UI) by the BFF.

| Area | Endpoints |
|---|---|
| Auth | `POST /api/auth/login` · `POST /api/auth/quick-login` · `GET /api/auth/me` |
| Rides | `GET /api/rides` · `GET /api/rides/{slug}` |
| Virtual Pass | `POST /api/reservations` · `GET /api/reservations` |
| Dining | `GET /api/restaurants` · `POST /api/orders` · `PATCH /api/orders/{id}/status` *(ops)* |
| Guests | `GET /api/guests` · `POST /api/guests` |
| Turnstile | `POST /api/turnstile/verify` |
| Alerts | `GET /api/alerts/stream/{guest_id}` *(SSE)* |
| Concierge | `POST /api/concierge/chat` · `POST /api/concierge/rebook-weather` |
| Ops simulation | `POST /admin/sim/rain` · `POST /admin/sim/reset` *(ops)* |
| Health | `GET /health` |

## Testing

```bash
# Event contract schemas
pnpm run contracts:test

# Python tests (from repo root)
pip install fastapi httpx pytest pytest-asyncio asyncpg redis aiokafka pydantic-settings python-dotenv
pip install -e services/concierge-agent
pytest
```

| Suite | What it proves | Needs infra? |
|---|---|---|
| `test_concierge_guardrails.py` | Height-safety rules, fail-closed on unknown data, LLM can't override guardrails, rain rebooking | No (fakes) |
| `test_bff_concurrency.py` | 200 concurrent slot claims never oversell; rate limiter returns `429` with `Retry-After` | Postgres + Redis |
| `test_production_qa.py` | End-to-end API checks against a running BFF at `127.0.0.1:8000` | Running BFF |

## Observability

The BFF is instrumented with OpenTelemetry (FastAPI, asyncpg, Redis) and exposes Prometheus metrics.

- **Grafana**: http://localhost:3030 (pre-provisioned datasources)
- **Prometheus**: http://localhost:9091
- **Redpanda Console**: http://localhost:8088 (inspect topics and consumer groups)

## Design decisions

- **Safety enforced in depth.** Height checks run in the agent's pure-Python `guardrails.py` (no LLM, no I/O, fails closed on missing data). A Postgres trigger repeats the check, so no code path can seat a rider below a ride's minimum height.
- **No overselling.** Slot claims use an atomic Redis Lua script as a fast path, and a Postgres trigger enforces `booked + n <= capacity` as the source of truth.
- **LLM as planner, not authority.** The model only phrases and ranks options from verified facts. If it fails or times out, the system falls back to a deterministic plan.
- **CDC over dual writes.** State changes flow from Postgres through Debezium, so alerts and downstream consumers can't drift from the database.
- **Typed event contracts.** Topics such as `ride.wait.v1` and `agent.actions.v1` have JSON Schemas and examples in `packages/contracts`, validated by tests.
- **Rate limiting.** A sliding-window limiter applies per IP, device and ticket.
- **Signed pass tokens.** QR payloads are HMAC-signed (`PP1.<body>.<sig>`) and verified in constant time.

## Roadmap

- [ ] Native mobile shell (Expo) and micro-frontends, as described in `ARCHITECTURE.md`
- [ ] Generated TypeScript API client from the BFF OpenAPI schema
- [ ] k6 load test for the "park opening rush" and a Grafana dashboard for it
- [ ] CI pipeline (tests, SAST and container scanning)
- [ ] Replace the demo auth with a production identity provider

## Contributing

Issues and pull requests are welcome. Please open an issue first to discuss significant changes, and run the test suites above before submitting.

## License

No license file is included in this repository yet. Add one (for example MIT) to clarify usage terms.
