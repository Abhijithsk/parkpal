#!/usr/bin/env node
// End-to-end CDC verification: Postgres WAL settings -> publication -> replication slot -> connector
// -> Redpanda topics -> a live UPDATE appears as a Debezium change event.
// Run via: pnpm run verify-cdc   (loads .env with `node --env-file=.env`)
import { execFileSync } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import { randomInt } from 'node:crypto';

const CONNECT_URL = process.env.CONNECT_URL ?? `http://localhost:${process.env.DEBEZIUM_HOST_PORT ?? '8083'}`;
const CONNECTOR = process.env.CDC_CONNECTOR_NAME || 'parkpal-pg-cdc';
const PG_USER = process.env.POSTGRES_USER ?? 'parkpal';
const PG_DB = process.env.POSTGRES_DB ?? 'parkpal';
const COMPOSE = ['compose', '--env-file', '.env', '-f', 'infra/docker-compose.yml'];
const EXPECTED_TOPICS = ['parkpal.public.rides', 'parkpal.public.reservations', 'parkpal.public.food_orders'];
const EXPECTED_TABLES = ['food_orders', 'reservations', 'rides'];

let failures = 0;
const ok = (m) => console.log(`  ✔ ${m}`);
const bad = (m) => { failures++; console.error(`  ✖ ${m}`); };
const check = (cond, pass, fail) => (cond ? ok(pass) : bad(fail));

function dc(service, args, timeout = 20_000) {
  return execFileSync('docker', [...COMPOSE, 'exec', '-T', service, ...args], {
    encoding: 'utf8', timeout, stdio: ['ignore', 'pipe', 'pipe'],
  });
}
const psql = (sql) => dc('postgres', ['psql', '-U', PG_USER, '-d', PG_DB, '-v', 'ON_ERROR_STOP=1', '-tA', '-c', sql]).trim();
const rpk = (args, timeout) => dc('redpanda', ['rpk', ...args], timeout);

/** Parse the HIGH-WATERMARK of partition 0 from `rpk topic describe -p` (last integer on the row). */
function highWatermark(topic) {
  const out = rpk(['topic', 'describe', topic, '-p']);
  const row = out.split('\n').find((l) => /^\s*0\s/.test(l));
  const nums = row?.match(/\d+/g);
  if (!nums) throw new Error(`cannot parse partition row from:\n${out}`);
  return Number(nums[nums.length - 1]);
}

async function main() {
  console.log('1. PostgreSQL logical-decoding prerequisites');
  check(psql('SHOW wal_level') === 'logical', 'wal_level = logical', `wal_level is "${psql('SHOW wal_level')}", expected logical`);
  const tables = psql("SELECT string_agg(tablename, ',' ORDER BY tablename) FROM pg_publication_tables WHERE pubname='parkpal_cdc'");
  check(tables === EXPECTED_TABLES.join(','), `publication parkpal_cdc covers ${tables}`, `publication tables are "${tables}", expected ${EXPECTED_TABLES.join(',')}`);
  const ident = psql("SELECT string_agg(relname || ':' || relreplident::text, ',' ORDER BY relname) FROM pg_class WHERE relname IN ('rides','reservations','food_orders')");
  check(ident.split(',').every((x) => x.endsWith(':f')), 'REPLICA IDENTITY FULL on all captured tables', `replica identity: ${ident}`);

  console.log('2. Debezium connector');
  const res = await fetch(`${CONNECT_URL}/connectors/${CONNECTOR}/status`, { signal: AbortSignal.timeout(10_000) }).catch(() => null);
  if (!res || res.status !== 200) {
    bad(`connector "${CONNECTOR}" not found at ${CONNECT_URL} — run: pnpm run register-cdc`);
    return;
  }
  const st = await res.json();
  check(st.connector?.state === 'RUNNING', 'connector RUNNING', `connector state ${st.connector?.state}`);
  const taskStates = (st.tasks ?? []).map((t) => t.state);
  check(taskStates.length > 0 && taskStates.every((s) => s === 'RUNNING'), `tasks RUNNING [${taskStates}]`, `task states [${taskStates}]`);

  console.log('3. Replication slot');
  const slot = psql("SELECT active FROM pg_replication_slots WHERE slot_name='parkpal_slot'");
  check(slot === 't', 'slot parkpal_slot exists and is active', slot === '' ? 'slot parkpal_slot missing' : 'slot parkpal_slot is inactive');

  console.log('4. Redpanda topics');
  const topics = rpk(['topic', 'list']);
  for (const t of EXPECTED_TOPICS) check(topics.includes(t), `topic ${t}`, `topic ${t} missing`);
  if (failures) return;

  console.log('5. Live change event round-trip (UPDATE rides -> parkpal.public.rides)');
  const topic = 'parkpal.public.rides';
  const rideId = 'cosmic-carousel';
  const original = Number(psql(`SELECT wait_minutes FROM rides WHERE id='${rideId}'`));
  const marker = 200 + randomInt(0, 300); // outside the seed range, so it cannot be a stale event
  const before = highWatermark(topic);
  psql(`UPDATE rides SET wait_minutes=${marker} WHERE id='${rideId}'`);
  let event = null;
  try {
    for (let i = 0; i < 15 && !event; i++) {
      await sleep(1000);
      const hwm = highWatermark(topic);
      for (let off = before; off < hwm && !event; off++) {
        const raw = rpk(['topic', 'consume', topic, '-p', '0', '-o', String(off), '-n', '1', '-f', '%v'], 15_000).trim();
        let msg; try { msg = JSON.parse(raw); } catch { continue; }
        if (msg.after?.id === rideId && msg.after?.wait_minutes === marker) event = msg;
      }
    }
  } finally {
    psql(`UPDATE rides SET wait_minutes=${original} WHERE id='${rideId}'`); // restore seed state
  }
  check(Boolean(event), `received change event (op=${event?.op}) wait ${event?.before?.wait_minutes} -> ${event?.after?.wait_minutes}`,
    'no change event observed within 15s (check: docker compose logs debezium-connect)');
  if (event) check(event.before?.wait_minutes === original, 'event carries full `before` image (REPLICA IDENTITY FULL)', `before image missing/incorrect: ${JSON.stringify(event.before)}`);
}

try {
  await main();
} catch (e) {
  bad(`unexpected error: ${e.stderr?.toString().trim() || e.message}`);
}
console.log(failures ? `\n✖ CDC verification FAILED (${failures} problem${failures > 1 ? 's' : ''})` : '\n✔ CDC pipeline verified end-to-end');
process.exit(failures ? 1 : 0);

