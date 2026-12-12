// Registry of contract schemas -> Kafka topic names. Consumers/producers import from here so topic names
// and schema ids never drift apart.
import { readFileSync } from 'node:fs';

const load = (file) => JSON.parse(readFileSync(new URL(`./schemas/${file}`, import.meta.url), 'utf8'));

export const contracts = Object.freeze({
  'ride.wait.v1':        { topic: 'ride.wait.v1',        schema: load('ride.wait.v1.schema.json') },
  'crowd.footfall.v1':   { topic: 'crowd.footfall.v1',   schema: load('crowd.footfall.v1.schema.json') },
  'alerts.outbound.v1':  { topic: 'alerts.outbound.v1',  schema: load('alerts.outbound.v1.schema.json') },
  'agent.actions.v1':    { topic: 'agent.actions.v1',    schema: load('agent.actions.v1.schema.json') },
});

// Debezium CDC topics (envelope schema is Debezium's; payload rows mirror infra/postgres/init.sql)
export const cdcTopics = Object.freeze({
  rides: 'parkpal.public.rides',
  reservations: 'parkpal.public.reservations',
  foodOrders: 'parkpal.public.food_orders',
});
