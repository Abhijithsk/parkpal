#!/usr/bin/env node
// Registers (or updates, idempotently) the Debezium Postgres connector.
// Run via: pnpm run register-cdc   (loads .env with `node --env-file=.env`)
import { readFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';

const CONNECT_URL = process.env.CONNECT_URL ?? `http://localhost:${process.env.DEBEZIUM_HOST_PORT ?? '8083'}`;
const TEMPLATE = new URL('../infra/debezium/pg-connector.json', import.meta.url);

/** Replace ${VAR} placeholders from the environment; fail loudly on any that are unset. */
function render(text) {
  const missing = new Set();
  const out = text.replace(/\$\{([A-Z0-9_]+)\}/g, (_, name) => {
    const v = process.env[name];
    if (v === undefined || v === '') missing.add(name);
    return v ?? '';
  });
  if (missing.size) {
    console.error(`✖ Missing environment variables: ${[...missing].join(', ')} (check .env)`);
    process.exit(1);
  }
  return out;
}

async function http(method, path, body) {
  const res = await fetch(`${CONNECT_URL}${path}`, {
    method,
    headers: body ? { 'Content-Type': 'application/json', Accept: 'application/json' } : { Accept: 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(15_000),
  });
  const text = await res.text();
  let json;
  try { json = text ? JSON.parse(text) : undefined; } catch { json = undefined; }
  return { status: res.status, json, text };
}

async function waitForConnect(timeoutMs = 180_000) {
  const start = Date.now();
  process.stdout.write(`Waiting for Kafka Connect at ${CONNECT_URL} `);
  while (Date.now() - start < timeoutMs) {
    try {
      const r = await http('GET', '/connectors');
      if (r.status === 200) { console.log(' ready'); return; }
    } catch { /* not up yet */ }
    process.stdout.write('.');
    await sleep(3000);
  }
  console.error(`\n✖ Kafka Connect not reachable after ${timeoutMs / 1000}s. Is the stack up? (pnpm run up; pnpm run ps)`);
  process.exit(1);
}

const spec = JSON.parse(render(readFileSync(TEMPLATE, 'utf8')));
const name = process.env.CDC_CONNECTOR_NAME || spec.name;

await waitForConnect();

// PUT /connectors/{name}/config is create-or-update, so re-running is safe.
const put = await http('PUT', `/connectors/${encodeURIComponent(name)}/config`, spec.config);
if (![200, 201].includes(put.status)) {
  console.error(`✖ Registering connector failed (HTTP ${put.status}): ${put.text}`);
  process.exit(1);
}
console.log(`✔ Connector "${name}" ${put.status === 201 ? 'created' : 'updated'}`);

// Wait until connector + task report RUNNING
const deadline = Date.now() + 90_000;
let last = '';
while (Date.now() < deadline) {
  const s = await http('GET', `/connectors/${encodeURIComponent(name)}/status`);
  if (s.status === 200 && s.json) {
    const c = s.json.connector?.state;
    const tasks = (s.json.tasks ?? []).map((t) => t.state);
    last = `connector=${c} tasks=[${tasks.join(',')}]`;
    if (c === 'FAILED' || tasks.includes('FAILED')) {
      console.error(`✖ ${last}`);
      for (const t of s.json.tasks ?? []) if (t.trace) console.error(t.trace.split('\n').slice(0, 8).join('\n'));
      process.exit(1);
    }
    if (c === 'RUNNING' && tasks.length > 0 && tasks.every((t) => t === 'RUNNING')) {
      console.log(`✔ ${last}`);
      console.log('Next: pnpm run verify-cdc');
      process.exit(0);
    }
  }
  await sleep(2000);
}
console.error(`✖ Timed out waiting for RUNNING (${last})`);
process.exit(1);
