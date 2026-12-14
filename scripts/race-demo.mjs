#!/usr/bin/env node
// Demonstrates, against a running stack, that concurrent buyers cannot oversell
// a tier and that a retried request does not book twice.
//
//   node scripts/race-demo.mjs [baseUrl]        (default http://localhost:8080)
//
// It leaves the stock as it found it: every hold it creates is cancelled.

import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';

const BASE_URL = (process.argv[2] ?? 'http://localhost:8080').replace(/\/$/, '');
const API = `${BASE_URL}/api/v1`;
const EXTRA_BUYERS = 40;
const DUPLICATE_REQUESTS = 20;
// The availability endpoint is a cached display value (5 s). It is refreshed
// after every booking commits, but a reader can still be handed a count from
// just before the last commit, so each check allows it one cache lifetime.
const CACHE_CATCH_UP_MS = 6_000;
const CACHE_POLL_MS = 250;

async function api(path, { method = 'GET', userId, idempotencyKey, body } = {}) {
  const startedAt = performance.now();
  const response = await fetch(`${API}${path}`, {
    method,
    headers: {
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      ...(userId ? { 'X-User-Id': userId } : {}),
      ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  return {
    status: response.status,
    body: await response.json(),
    ms: performance.now() - startedAt,
  };
}

async function availableIn(eventId, tierId) {
  const { body } = await api(`/events/${eventId}/availability`);
  return body.tiers.find((tier) => tier.tierId === tierId).availableQuantity;
}

/** The displayed count, once it shows `expected` or the cache has had time to catch up. */
async function settledAvailability(eventId, tierId, expected) {
  const deadline = performance.now() + CACHE_CATCH_UP_MS;
  for (;;) {
    const available = await availableIn(eventId, tierId);
    if (available === expected || performance.now() >= deadline) {
      return available;
    }
    await sleep(CACHE_POLL_MS);
  }
}

function reserveOne(eventId, tierId, userId = randomUUID(), idempotencyKey = randomUUID()) {
  return api('/bookings', {
    method: 'POST',
    userId,
    idempotencyKey,
    body: { eventId, items: [{ tierId, quantity: 1 }] },
  }).then((result) => ({ ...result, userId }));
}

function percentile(sortedValues, fraction) {
  return sortedValues[
    Math.min(sortedValues.length - 1, Math.floor(sortedValues.length * fraction))
  ];
}

const failures = [];
function check(description, passed) {
  console.log(`  ${passed ? 'PASS' : 'FAIL'}  ${description}`);
  if (!passed) {
    failures.push(description);
  }
}

// --- Pick the concert with the least stock: its cheapest tier is the target. ---
const { body: catalog } = await api('/events');
const candidates = await Promise.all(
  catalog.events.map(async ({ id }) => (await api(`/events/${id}`)).body),
);
const event = candidates.sort(
  (a, b) => a.tiers.at(-1).totalQuantity - b.tiers.at(-1).totalQuantity,
)[0];
const tier = event.tiers.at(-1);
const stock = await availableIn(event.id, tier.id);

console.log(`\nTarget: ${event.name} / ${tier.name}, ${stock} tickets left (${BASE_URL})`);
if (stock === 0) {
  console.error('Nothing left to race for. Run `pnpm db:reset`, then try again.');
  process.exit(1);
}

// --- 1. More buyers than tickets, all at once. ---
const buyers = stock + EXTRA_BUYERS;
console.log(`\n1. ${buyers} buyers request one ticket each, at the same moment`);
const attempts = await Promise.all(
  Array.from({ length: buyers }, () => reserveOne(event.id, tier.id)),
);
const held = attempts.filter((attempt) => attempt.status === 201);
const soldOut = attempts.filter(
  (attempt) => attempt.status === 409 && attempt.body.code === 'INSUFFICIENT_INVENTORY',
);

check(`exactly ${stock} buyers got a ticket (got ${held.length})`, held.length === stock);
check(
  `the other ${EXTRA_BUYERS} were told it is sold out (got ${soldOut.length})`,
  soldOut.length === EXTRA_BUYERS,
);
check('no request ended any other way', held.length + soldOut.length === buyers);
check(
  'every booking has its own id',
  new Set(held.map((attempt) => attempt.body.id)).size === held.length,
);
check('stock is now 0, not negative', (await settledAvailability(event.id, tier.id, 0)) === 0);

const latencies = attempts.map((attempt) => attempt.ms).sort((a, b) => a - b);
console.log(
  `  booking latency under this burst: p50 ${percentile(latencies, 0.5).toFixed(0)} ms, ` +
    `p95 ${percentile(latencies, 0.95).toFixed(0)} ms, max ${latencies.at(-1).toFixed(0)} ms`,
);

// --- 2. One request, sent many times at once with the same Idempotency-Key. ---
const cancel = (attempt) =>
  api(`/bookings/${attempt.body.id}/cancel`, { method: 'POST', userId: attempt.userId });
if (held.length > 0) {
  await cancel(held.pop());
}
console.log(
  `\n2. One buyer's request arrives ${DUPLICATE_REQUESTS} times with the same Idempotency-Key`,
);
const buyer = randomUUID();
const key = randomUUID();
const duplicates = await Promise.all(
  Array.from({ length: DUPLICATE_REQUESTS }, () => reserveOne(event.id, tier.id, buyer, key)),
);
const created = duplicates.filter((attempt) => attempt.status === 201);
const replayed = duplicates.filter((attempt) => attempt.status === 200);

check(`one request created the booking (got ${created.length})`, created.length === 1);
check(
  `the other ${DUPLICATE_REQUESTS - 1} were answered with that same booking (got ${replayed.length})`,
  replayed.length === DUPLICATE_REQUESTS - 1 &&
    new Set(duplicates.map((attempt) => attempt.body.id)).size === 1,
);
check('only one ticket was taken', (await settledAvailability(event.id, tier.id, 0)) === 0);

// --- Clean up: release everything this script held. ---
await Promise.all([...held, ...created].map(cancel));
check(
  `stock is back to ${stock} after cancelling`,
  (await settledAvailability(event.id, tier.id, stock)) === stock,
);

console.log(
  failures.length === 0 ? '\nAll checks passed.\n' : `\n${failures.length} check(s) FAILED.\n`,
);
process.exit(failures.length === 0 ? 0 : 1);
