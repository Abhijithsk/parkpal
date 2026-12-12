/* ParkPal MongoDB bootstrap — runs once on first volume init via mongosh (as root).
 *
 * Collections
 *   footfall_counts      time-series  crowd density per zone (crowd.footfall.v1)        TTL 7d
 *   ride_status_history  time-series  ride status / wait history (ride.wait.v1)        TTL 30d
 *   agent_traces         document     LangGraph run traces + guardrail verdicts         TTL 30d
 *   alerts_log           document     delivered/pending outbound alerts (alerts.outbound.v1) TTL 30d
 *
 * alerts_log is created LAST on purpose: the compose healthcheck treats its existence as
 * "initialisation finished" (the entrypoint's temporary mongod answers ping before init scripts end).
 * Every step is idempotent so a manual re-run is harmless.
 */
const dbName  = process.env.MONGO_DB       || 'parkpal';
const appUser = process.env.MONGO_APP_USER || 'parkpal_app';
const appPass = process.env.MONGO_APP_PASSWORD;
if (!appPass) {
  throw new Error('MONGO_APP_PASSWORD is not set in the mongo container environment');
}

const d = db.getSiblingDB(dbName);
const DAY = 24 * 60 * 60;

function ensureCollection(name, options) {
  if (!d.getCollectionNames().includes(name)) {
    d.createCollection(name, options);
    print(`init.js: created ${name}`);
  } else {
    print(`init.js: ${name} already exists`);
  }
}

// ── Application user: readWrite on this database only (no root in app code) ──
if (!d.getUser(appUser)) {
  d.createUser({ user: appUser, pwd: appPass, roles: [{ role: 'readWrite', db: dbName }] });
  print(`init.js: created user ${appUser}`);
}

// ── footfall_counts (time-series) ──
ensureCollection('footfall_counts', {
  timeseries: { timeField: 'ts', metaField: 'meta', granularity: 'seconds' },
  expireAfterSeconds: 7 * DAY,
});
d.footfall_counts.createIndex({ 'meta.zone_id': 1, ts: -1 });

// ── ride_status_history (time-series) ──
ensureCollection('ride_status_history', {
  timeseries: { timeField: 'ts', metaField: 'meta', granularity: 'seconds' },
  expireAfterSeconds: 30 * DAY,
});
d.ride_status_history.createIndex({ 'meta.ride_id': 1, ts: -1 });

// ── agent_traces ──
ensureCollection('agent_traces', {
  validator: {
    $jsonSchema: {
      bsonType: 'object',
      required: ['trace_id', 'ts', 'trigger', 'status', 'steps'],
      properties: {
        trace_id:  { bsonType: 'string', minLength: 8 },
        ts:        { bsonType: 'date' },
        family_id: { bsonType: ['string', 'null'] },
        trigger:   { bsonType: 'object', required: ['type'] },
        status:    { enum: ['running', 'completed', 'blocked_by_guardrail', 'failed'] },
        steps:     { bsonType: 'array' },
        guardrail_checks: { bsonType: 'array' },
      },
    },
  },
  validationLevel: 'moderate',
  validationAction: 'error',
});
d.agent_traces.createIndex({ trace_id: 1 }, { unique: true });
d.agent_traces.createIndex({ family_id: 1, ts: -1 });
d.agent_traces.createIndex({ ts: 1 }, { expireAfterSeconds: 30 * DAY });

// ── alerts_log (created last; see header) ──
ensureCollection('alerts_log', {
  validator: {
    $jsonSchema: {
      bsonType: 'object',
      required: ['alert_id', 'ts', 'type', 'severity', 'audience'],
      properties: {
        alert_id: { bsonType: 'string', minLength: 8 },
        ts:       { bsonType: 'date' },
        type:     { bsonType: 'string' },
        severity: { enum: ['info', 'warning', 'critical'] },
        audience: { bsonType: 'object', required: ['kind'] },
        delivery: { bsonType: 'object' },
      },
    },
  },
  validationLevel: 'moderate',
  validationAction: 'error',
});
d.alerts_log.createIndex({ alert_id: 1 }, { unique: true });   // idempotent consumer: redelivery cannot double-log
d.alerts_log.createIndex({ 'audience.kind': 1, 'audience.id': 1, ts: -1 });
d.alerts_log.createIndex({ ts: 1 }, { expireAfterSeconds: 30 * DAY });

print('init.js: ParkPal MongoDB initialised');
