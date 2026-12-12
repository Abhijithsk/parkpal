import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import Ajv2020 from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';

const read = (rel) => JSON.parse(readFileSync(new URL(rel, import.meta.url), 'utf8'));
const names = ['ride.wait.v1', 'crowd.footfall.v1', 'alerts.outbound.v1', 'agent.actions.v1'];

const ajv = new Ajv2020({ strict: true, allErrors: true });
addFormats(ajv);
const validators = Object.fromEntries(
  names.map((n) => [n, ajv.compile(read(`../schemas/${n}.schema.json`))]),
);

test('every schema file is covered by this test', () => {
  const files = readdirSync(new URL('../schemas/', import.meta.url)).map((f) => f.replace('.schema.json', '')).sort();
  assert.deepEqual(files, [...names].sort());
});

for (const n of names) {
  test(`${n}: canonical example is valid`, () => {
    const v = validators[n];
    const ok = v(read(`../examples/${n}.example.json`));
    assert.ok(ok, JSON.stringify(v.errors, null, 2));
  });
}

test('ride.wait.v1 rejects negative wait, unknown status and extra fields', () => {
  const v = validators['ride.wait.v1'];
  const base = read('../examples/ride.wait.v1.example.json');
  assert.equal(v({ ...base, wait_minutes: -1 }), false);
  assert.equal(v({ ...base, status: 'exploding' }), false);
  assert.equal(v({ ...base, surprise: true }), false);
});

test('crowd.footfall.v1 rejects density > 1', () => {
  const base = read('../examples/crowd.footfall.v1.example.json');
  assert.equal(validators['crowd.footfall.v1']({ ...base, density: 1.4 }), false);
});

test('alerts.outbound.v1 requires audience.id unless kind = all', () => {
  const v = validators['alerts.outbound.v1'];
  const base = read('../examples/alerts.outbound.v1.example.json');
  assert.equal(v({ ...base, audience: { kind: 'family' } }), false);
  assert.equal(v({ ...base, audience: { kind: 'all' } }), true, JSON.stringify(v.errors));
});

test('agent.actions.v1: an executed action can never carry a failed guardrail', () => {
  const v = validators['agent.actions.v1'];
  const base = read('../examples/agent.actions.v1.example.json');
  const failed = structuredClone(base);
  failed.guardrail.passed = false;
  failed.guardrail.checks[0].passed = false;
  assert.equal(v(failed), false, 'executed + guardrail.passed=false must be rejected');
  failed.status = 'blocked_by_guardrail';
  assert.equal(v(failed), true, JSON.stringify(v.errors));
});

test('agent.actions.v1: rebook actions must name the target ride and slot', () => {
  const v = validators['agent.actions.v1'];
  const base = structuredClone(read('../examples/agent.actions.v1.example.json'));
  delete base.payload.to_slot_id;
  assert.equal(v(base), false);
});
