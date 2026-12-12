# ARCHITECTURE.md — ParkPal (Project Brief #05)
**Domain:** Theme Park Live Ride Queue, Virtual Pass & Food Pickup App  
**Hackathon:** Agentic AI & Skills Hackathon (32-Hour Solo Build, 100-Point Rubric)  
**Winning Strategy:** Gamma's distributed systems & CDC pipeline + Alpha's strict MFE/BFF boundaries & CI gates + Beta's 1-click Agentic AI Rain-Rebooking demo with deterministic height-safety guardrails.

---

## 1. Monorepo Structure (`pnpm` workspaces + `uv`)
```text
parkpal/
├─ apps/
│  ├─ shell/                    # Expo host: router, auth, MFE registry, SSE alert banner
│  ├─ mfe-park-map/             # Wait times, height filter, rain/pause alerts
│  ├─ mfe-virtual-pass/         # Return-time slots, my passes
│  └─ mfe-dining/               # Menus, cart, tray-ready tracker
├─ packages/
│  ├─ contracts/                # JSON-schema event contracts + OpenAPI snapshot
│  ├─ api-client/               # Generated TypeScript client from BFF OpenAPI
│  ├─ ui-kit/                   # Shared design tokens and UI components
│  └─ mfe-bus/                  # Tiny typed event emitter (only cross-MFE channel)
├─ services/
│  ├─ bff/                      # FastAPI: routers/, deps/, ratelimit.py, sse.py, otel.py
│  ├─ ride-sim/                 # Publishes simulated live wait times and footfall
│  ├─ alert-service/            # Consumes CDC & alerts topics, pushes via Redis pub/sub to SSE
│  └─ concierge-agent/          # LangGraph graph, tools/, deterministic guardrails.py
├─ infra/
│  ├─ docker-compose.yml        # postgres, mongo, redis, redpanda, connect, otel, prom, grafana
│  ├─ postgres/init.sql         # DDL + seed data
│  ├─ mongo/init.js             # Time-series & document collections
│  ├─ debezium/pg-connector.json
│  ├─ grafana/dashboards/       # park-opening-rush.json
│  └─ k6/opening-rush.js        # Load test script for morning rush demo
├─ .github/workflows/ci.yml     # SonarCloud, Semgrep, CodeQL, Trivy, tests
└─ docs/                        # PPT Mermaid diagrams, ADRs