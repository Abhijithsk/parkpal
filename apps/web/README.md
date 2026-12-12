# ParkPal Web (Module 4)

React + Vite + TypeScript + Tailwind. Guest App and Park Ops, proxied to the BFF (no CORS).

    cd apps/web
    cp .env.example .env     # set VITE_MAYA_FAMILY_ID (see below)
    npm install
    npm run dev              # http://localhost:5173
    npm run build            # type-check + production build

BFF defaults to http://127.0.0.1:8000. Override: `BFF_URL=http://host:port npm run dev`.

## Maya's family ID
`POST /api/reservations` and `/api/orders` need a family UUID. Find it with:

    grep -i -n "maya" infra/postgres/init.sql

Put it in `.env` as `VITE_MAYA_FAMILY_ID`, or paste it once into the yellow prompt in the UI (saved in localStorage).

## If the BFF's order schema differs
All request/response shaping lives in `src/lib/api.ts` (`createOrder`, `listRestaurants`).
