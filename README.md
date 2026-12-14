# Encore: concert ticket booking

An end-to-end ticket booking system: a React + TypeScript web app and a NestJS + TypeScript API on PostgreSQL and Redis. Buyers browse concerts, hold tickets in three tiers (VIP $100, Front Row $50, General Admission $10), and pay through a simulated payment step.

The property everything else is built around: **two buyers can never get the same ticket, and a tier can never be oversold**, however many requests arrive at once and however often they are retried.

```bash
docker compose up --build
```

Then open http://localhost:8080. The API docs are at http://localhost:8080/api/docs.

## Contents

1. [Quick start](#quick-start)
2. [Architecture](#architecture)
3. [Data model](#data-model)
4. [Booking lifecycle](#booking-lifecycle)
5. [How double-booking is prevented](#how-double-booking-is-prevented)
6. [Idempotency](#idempotency)
7. [Payment and holds](#payment-and-holds)
8. [Caching](#caching)
9. [API reference](#api-reference)
10. [Running and developing locally](#running-and-developing-locally)
11. [Configuration](#configuration)
12. [Testing](#testing)
13. [Decisions and trade-offs](#decisions-and-trade-offs)
14. [Scaling and availability strategy](#scaling-and-availability-strategy)
15. [Operations](#operations)
16. [Known limitations and future work](#known-limitations-and-future-work)

## Quick start

Requirements: Docker with Compose. Nothing else is needed to run the system.

```bash
docker compose up --build
```

This starts PostgreSQL, Redis, a one-off job that applies migrations and seeds two concerts, the API, and nginx serving the web app.

| What                           | Where                          |
| ------------------------------ | ------------------------------ |
| Web app                        | http://localhost:8080          |
| API                            | http://localhost:8080/api/v1   |
| Interactive API docs (OpenAPI) | http://localhost:8080/api/docs |

Host ports (8080 for the web app, 55432 for PostgreSQL, 56379 for Redis) can be changed in a `.env` file; see `.env.example`.

**Things to try**

- **Book tickets.** Pick a concert, choose quantities, reserve, then pay. Users are mocked: switch between six of them (Alice to Frank) in the header.
- **Simulate payment outcomes.** On the checkout page choose approve, decline, or "provider does not respond". A decline puts the tickets back on sale at once. A timeout keeps the hold so you can retry. Five timeouts in a row open that API instance's payment circuit breaker: for the next 10 seconds it answers every payment, from any user, with `503` at once.
- **Race for the last tickets by hand.** "Midnight Sessions" has only 5 VIP tickets. Open two browser windows as two users and try to take them all in both.
- **Race automatically.** With the stack running (Node 22 required, no install needed):

  ```bash
  node scripts/race-demo.mjs
  ```

  It fires more simultaneous buyers than there are tickets, checks that exactly the stock was sold, replays one request 20 times with the same idempotency key, and then cancels its holds. To see it across several API instances, start the stack with `docker compose up --build --scale api=3`.

## Architecture

A modular monolith: one stateless API process, split into modules with explicit boundaries, deployed as many identical containers behind a load balancer.

```mermaid
flowchart LR
  browser["Browser<br/>React single-page app"]

  subgraph stack["Docker Compose"]
    nginx["nginx<br/>static files, /api proxy"]

    subgraph api["API container (stateless, 1..N replicas)"]
      catalog["catalog<br/>concerts, tiers, stock"]
      bookings["bookings<br/>holds, idempotency, expiry job"]
      payments["payments<br/>simulated gateway"]
    end

    pg[("PostgreSQL<br/>source of truth")]
    redis[("Redis<br/>cache and feature flag")]
  end

  browser --> nginx
  nginx --> catalog
  nginx --> bookings
  bookings --> catalog
  bookings --> payments
  catalog --> pg
  bookings --> pg
  catalog -.-> redis
```

| Module           | Owns                                                         | Notes                                                                                         |
| ---------------- | ------------------------------------------------------------ | --------------------------------------------------------------------------------------------- |
| `catalog`        | Concerts, tiers and their stock                              | Serves the cached read side. `TicketInventory` is the only code that locks and changes stock. |
| `bookings`       | Bookings, idempotency keys, the hold lifecycle               | Orchestrates a reservation in one transaction. Runs the expiry job.                           |
| `payments`       | The `PaymentGateway` port                                    | The only external-style dependency, so the only abstraction. The adapter is a simulator.      |
| `infrastructure` | PostgreSQL pool, Redis cache, metrics, feature flag, logging | No business rules.                                                                            |
| `common`         | Errors, HTTP plumbing, circuit breaker, timeouts             | Shared by the modules.                                                                        |

Each module is layered controller → service → repository. Controllers translate HTTP and nothing else. Services hold the business rules. Repositories hold the SQL. A transaction is passed to repositories as an explicit parameter; there is no hidden request context.

**Why a monolith.** The guarantee that matters (a booking and its stock change together or not at all) is a single ACID transaction when inventory and bookings share a database. Splitting them into services would turn that into a distributed transaction for no gain at this size. The module boundaries are where a split would happen if a team or a scaling need ever required it.

**Stack.** Node.js 22, NestJS 12, Drizzle ORM 0.45 on `pg`, Zod 4, PostgreSQL 17, Redis 8, React 19, Vite 8, TanStack Query 5, Tailwind CSS 4, Vitest 5, Testcontainers.

## Data model

```mermaid
erDiagram
  EVENTS ||--|{ TICKET_TIERS : "has"
  EVENTS ||--o{ BOOKINGS : "is booked in"
  BOOKINGS ||--|{ BOOKING_ITEMS : "contains"
  TICKET_TIERS ||--o{ BOOKING_ITEMS : "is sold as"
  BOOKINGS ||--o| IDEMPOTENCY_KEYS : "was created by"

  EVENTS {
    uuid id PK
    text name
    text venue
    timestamptz starts_at
  }
  TICKET_TIERS {
    uuid id PK
    uuid event_id FK
    text name
    int price_cents
    int total_quantity
    int available_quantity
  }
  BOOKINGS {
    uuid id PK
    uuid user_id
    uuid event_id FK
    booking_status status
    int total_cents
    char currency
    timestamptz expires_at
    timestamptz confirmed_at
    text payment_reference
    text failure_reason
  }
  BOOKING_ITEMS {
    uuid booking_id PK, FK
    uuid tier_id PK, FK
    int quantity
    int unit_price_cents
  }
  IDEMPOTENCY_KEYS {
    uuid user_id PK
    text key PK
    text request_hash
    uuid booking_id FK
    timestamptz created_at
  }
```

The schema is defined in [`apps/api/src/infrastructure/database/schema.ts`](apps/api/src/infrastructure/database/schema.ts) and applied by a plain SQL migration in [`apps/api/drizzle`](apps/api/drizzle).

| Constraint or index                                                                             | Purpose                                                                                                                 |
| ----------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `CHECK (available_quantity >= 0 AND available_quantity <= total_quantity)` on `ticket_tiers`    | The last line of defence. The database refuses any write that would oversell a tier or return more tickets than it has. |
| `UNIQUE (event_id, name)` on `ticket_tiers`                                                     | One tier per name per concert. Also serves lookups by `event_id`.                                                       |
| `PRIMARY KEY (user_id, key)` on `idempotency_keys`                                              | Makes a retried request wait for the first attempt, then replay it.                                                     |
| `CHECK (status <> 'CONFIRMED' OR (confirmed_at IS NOT NULL AND payment_reference IS NOT NULL))` | A confirmed booking always has a payment.                                                                               |
| `CHECK` constraints on prices, totals and quantities                                            | No zero or negative money or tickets.                                                                                   |
| Partial index `bookings (expires_at) WHERE status = 'PENDING'`                                  | The expiry sweep only ever looks at live holds, so it stays cheap as history grows.                                     |
| Index `bookings (user_id, created_at DESC)`                                                     | "My bookings", newest first.                                                                                            |

Other choices:

- **Money is integer cents.** No floating point anywhere. The currency is always USD, as the assignment specifies.
- **Prices are copied onto the booking line** (`unit_price_cents`), so a later price change never alters an existing order.
- **Ids are UUIDv7**, generated by the application. They are time-ordered, which keeps B-tree inserts local.
- **No `users` table.** Users are mocked; `user_id` is an opaque id from the `X-User-Id` header.
- **Nothing is deleted.** A booking changes state instead, so there are no soft-delete flags to forget in a query.

## Booking lifecycle

```mermaid
stateDiagram-v2
  [*] --> PENDING: POST /bookings, tickets held
  PENDING --> CONFIRMED: payment approved
  PENDING --> PAYMENT_FAILED: payment declined, tickets released
  PENDING --> CANCELLED: buyer cancels, tickets released
  PENDING --> EXPIRED: hold time runs out, tickets released
  CONFIRMED --> [*]
  PAYMENT_FAILED --> [*]
  CANCELLED --> [*]
  EXPIRED --> [*]
```

Only a `PENDING` booking holds tickets that can still go back on sale. Every transition out of `PENDING` is one guarded `UPDATE ... WHERE status = 'PENDING'`, so exactly one of the competing transitions can win.

## How double-booking is prevented

Tickets within a tier are interchangeable, so "the same ticket booked twice" means "more tickets promised than exist". A reservation is one `READ COMMITTED` transaction ([`booking.service.ts`](apps/api/src/modules/bookings/booking.service.ts), [`ticket-inventory.ts`](apps/api/src/modules/catalog/ticket-inventory.ts)):

```sql
BEGIN;

-- 1. Claim the idempotency key (see "Idempotency").
INSERT INTO idempotency_keys (user_id, key, request_hash) VALUES ($1, $2, $3)
ON CONFLICT DO NOTHING;

-- 2. Lock the requested tier rows, always in ascending id order.
SELECT id, name, price_cents, available_quantity
  FROM ticket_tiers
 WHERE event_id = $4 AND id = ANY($5)
 ORDER BY id
   FOR UPDATE;

-- 3. In application code, under the lock: is every line in stock?
--    If not, ROLLBACK and answer 409 with every tier that is short.

-- 4. Decrement each tier. The WHERE clause repeats the check.
UPDATE ticket_tiers
   SET available_quantity = available_quantity - $qty
 WHERE id = $tier AND available_quantity >= $qty;

-- 5. Create the booking (PENDING, expires_at = now() + hold time) and its lines.
INSERT INTO bookings ...;
INSERT INTO booking_items ...;
UPDATE idempotency_keys SET booking_id = $booking WHERE user_id = $1 AND key = $2;

COMMIT;
```

Four independent things make overselling impossible:

1. **Row locks.** `SELECT ... FOR UPDATE` locks each requested tier row until the transaction ends. A second buyer of the same tier waits at step 2. When the first commits, the second reads the row as the first left it, never a stale count.
2. **A guarded decrement.** The `UPDATE` itself only matches if enough stock remains.
3. **A CHECK constraint.** PostgreSQL rejects any row with negative stock, whatever the application does.
4. **Idempotency.** A retry of the same request cannot take stock a second time.

Any one of the first three is enough to stop an oversell. They are layered on purpose: the lock gives clean, fair behaviour and complete error messages, and the other two would still hold if a future change got the locking wrong.

**Two buyers, one ticket left:**

```mermaid
sequenceDiagram
  participant A as Buyer A
  participant B as Buyer B
  participant DB as PostgreSQL

  A->>DB: BEGIN, claim key, SELECT tier FOR UPDATE
  DB-->>A: available = 1 (row now locked by A)
  B->>DB: BEGIN, claim key, SELECT tier FOR UPDATE
  Note over B,DB: B waits for A's row lock
  A->>DB: UPDATE available = 0, INSERT booking, COMMIT
  DB-->>B: available = 0 (the row as A left it)
  B->>DB: ROLLBACK
  Note over A: 201 Created, tickets held
  Note over B: 409 INSUFFICIENT_INVENTORY
```

**Deadlocks.** A booking can span several tiers, so it takes several row locks. Every transaction takes them in ascending tier-id order (`ORDER BY id` on the locking read; releases update tiers in the same order). Two transactions can therefore never each hold a row the other is waiting for.

**Why `READ COMMITTED` with explicit locks, not `SERIALIZABLE`.** Row locks make contending buyers queue, and each one then succeeds or fails on fresh data in a single attempt. `SERIALIZABLE` would also be correct, but it reports conflicts as errors that the application must retry, which under the heavy contention of an on-sale means wasted work and unpredictable latency. The isolation level is set on each transaction rather than inherited, so the behaviour does not depend on the server's default.

**Every wait has a deadline.** A buyer never waits indefinitely on a lock: `lock_timeout` (3 s), `statement_timeout` (5 s) and the connection pool's acquire timeout (3 s) turn a pile-up into `503 SERVICE_BUSY` with `Retry-After`, and the client retries with the same idempotency key.

**A lost connection is neither a lost booking nor a doubled one.** If the database connection drops in the middle of a reservation (a restart, a failover, a network fault), PostgreSQL rolls the transaction back, the API answers `503 SERVICE_BUSY` and stays up, and the pool opens a new connection for the next request. If it drops during `COMMIT`, the API cannot know the outcome. That is what the idempotency key is for: the retry either replays the booking that did commit or books for the first time.

**What the tests show** ([`reservation-concurrency.test.ts`](apps/api/test/integration/reservation-concurrency.test.ts), against real PostgreSQL):

- 100 simultaneous buyers for 10 tickets: exactly 10 succeed, 90 get `INSUFFICIENT_INVENTORY`, stock ends at 0.
- 30 simultaneous orders of 3 for 10 tickets: exactly 3 succeed, 1 ticket is left.
- Two buyers for the last ticket: exactly one wins.
- 40 two-tier orders naming the tiers in opposite orders: all complete, no deadlock.
- 80 mixed single- and multi-tier orders: no tier ends below zero and the books balance.
- With the database's default isolation level changed to `REPEATABLE READ`: still one winner, and every loser gets `INSUFFICIENT_INVENTORY`.
- A reservation whose database connection is killed while it waits for the lock: `503`, the API keeps running, and the retry with the same key books exactly once ([`bookings.e2e.test.ts`](apps/api/test/e2e/bookings.e2e.test.ts)).
- After every test: `available + held + sold = capacity` for every tier.

These tests were also run against deliberately broken code. Removing `FOR UPDATE`, removing the guard in the `UPDATE`, skipping the idempotency claim, or dropping the explicit isolation level each makes at least one of them fail.

## Idempotency

Networks drop responses and users double-click. Without protection, a retry of "hold 2 tickets" would hold 4.

`POST /bookings` requires an `Idempotency-Key` header, chosen by the client and unique per booking attempt. The key is stored in PostgreSQL **in the same transaction as the booking**:

- The key insert is the first statement. If the same key arrives again while the first attempt is still running, the second insert waits on the primary key until the first transaction ends.
- If the first attempt **committed**, the retry finds the key taken and returns the booking the first attempt created, as it is now (`200`, `Idempotency-Replayed: true`). If it has since been paid or cancelled, the retry shows that. No stock is touched.
- If the first attempt **rolled back** (sold out, an error), the key vanished with it, so the retry runs as a first attempt. A failed attempt does not burn the key.
- A key reused with a **different order** is rejected with `422 IDEMPOTENCY_KEY_REUSED`. The request's fingerprint (a hash of the concert and the items, in any order) is stored with the key.
- Keys are scoped per user and purged after 24 hours.

Because the key and the booking commit together, there is no in-between state to recover from: a key exists if and only if its booking exists.

`pay` and `cancel` need no key. They are idempotent by state: paying a confirmed booking returns it unchanged, cancelling a cancelled booking returns it unchanged, and the payment provider is given the booking id as its own idempotency key so a repeated charge is the same charge.

The web app generates one key per order and reuses it across retries ([`useIdempotencyKey.ts`](apps/web/src/features/bookings/useIdempotencyKey.ts)). It only retries failures where the outcome is unknown (no answer, or `503 SERVICE_BUSY`).

## Payment and holds

The assignment asks for simulated payment. The interesting part is where the payment call sits relative to the database:

```
POST /bookings/:id/pay
  1. Read the booking. Already CONFIRMED -> return it. Hold lapsed -> 409. Other state -> 409.
  2. Charge the provider. No transaction is open and no row is locked while waiting.
     Deadline 3 s, behind a circuit breaker. The booking id is the provider's idempotency key.
  3. Apply the result with one guarded write:
       approved -> UPDATE bookings SET status = 'CONFIRMED'
                    WHERE id = $1 AND status = 'PENDING' AND expires_at > now()
       declined -> PENDING -> PAYMENT_FAILED and the tickets go back on sale (one transaction)
```

- **A slow provider never holds a lock or a transaction open**, so it cannot block other buyers or exhaust the connection pool.
- **The payment can lose a race.** If the hold expired or was cancelled while the provider was charging, the guarded write matches no row. The approved charge is refunded and the buyer gets `409`. The tickets were already released exactly once.
- **So can a decline.** If a second payment attempt is declined after an earlier one was approved, the booking stays `CONFIRMED`, and that is what the buyer is told.
- **A provider outage does not cost the buyer their tickets.** A timeout or an open circuit answers `503 PAYMENT_UNAVAILABLE` and leaves the hold untouched, so the buyer can retry while it lasts.

**Releasing a hold** (cancel, decline, expiry) goes through one function ([`booking-holds.ts`](apps/api/src/modules/bookings/booking-holds.ts)). Its `UPDATE` matches only `PENDING` bookings and stock is returned in the same transaction, so when the three race for one booking the tickets go back on sale exactly once.

**Expiry** runs off the request path. Every API instance runs a small timer (every 5 s) that selects overdue holds with `FOR UPDATE SKIP LOCKED`, so several instances sweep at once without handling any hold twice and without waiting on each other. Until a sweep reaches an overdue hold, the API already reports it as `EXPIRED` and refuses payment for it.

The payment tokens for the simulator are `tok_approve`, `tok_decline` and `tok_timeout`.

## Caching

Redis caches the read-heavy data, cache-aside ([`cache.service.ts`](apps/api/src/infrastructure/cache/cache.service.ts)):

| Data                  | Key                               | TTL  | Invalidated                           |
| --------------------- | --------------------------------- | ---- | ------------------------------------- |
| Concert list          | `catalog:events`                  | 60 s | by TTL                                |
| Concert and tiers     | `catalog:event:{id}`              | 60 s | by TTL                                |
| Tickets left per tier | `catalog:event:{id}:availability` | 5 s  | after every committed change to stock |

Rules that keep the cache from ever affecting correctness:

- **The booking path never reads the cache.** Stock is read from PostgreSQL under a row lock. Cached availability is for display only, and the server has the final say when a buyer reserves.
- **Invalidation happens after the commit**, so readers cannot cache stock that might still roll back. A value whose load began before an invalidation is not written back.
- **Redis is optional.** Every Redis failure is absorbed and the query falls through to PostgreSQL. Commands have a 150 ms deadline, are not queued while disconnected, and after 5 consecutive failures a circuit breaker bypasses Redis for 10 s. Readiness does not depend on Redis: a cache outage should slow the system, not take it out of rotation.
- **One load per key.** Concurrent misses on the same key share a single database query, so an expiring key cannot stampede the database.

The catalog endpoints also send `Cache-Control: public, max-age=60`, so a CDN or browser can cache them. Availability and bookings send `no-store`.

## API reference

Base path `/api/v1`. JSON in and out. The interactive version, generated from the same Zod schemas that validate requests, is at `/api/docs`.

| Method and path                      | Purpose                                                     |
| ------------------------------------ | ----------------------------------------------------------- |
| `GET /events`                        | List concerts.                                              |
| `GET /events/{eventId}`              | A concert with its tiers, prices and the per-booking limit. |
| `GET /events/{eventId}/availability` | Tickets left in each tier.                                  |
| `POST /bookings`                     | Hold tickets. Requires `Idempotency-Key`.                   |
| `GET /bookings`                      | The caller's bookings, newest first (up to 50).             |
| `GET /bookings/{bookingId}`          | One of the caller's bookings.                               |
| `POST /bookings/{bookingId}/pay`     | Pay for a held booking (simulated).                         |
| `POST /bookings/{bookingId}/cancel`  | Release a hold.                                             |

Booking endpoints require `X-User-Id: <uuid>`, the mock identity. A booking is visible only to the user who made it; anyone else gets `404`.

**Hold tickets**

```bash
curl -s -X POST http://localhost:8080/api/v1/bookings \
  -H 'Content-Type: application/json' \
  -H 'X-User-Id: a11ce000-0000-4000-8000-000000000001' \
  -H "Idempotency-Key: $(uuidgen)" \
  -d '{
        "eventId": "22222222-2222-4222-8222-222222222222",
        "items": [{ "tierId": "22222222-2222-4222-8222-000000000001", "quantity": 2 }]
      }'
```

```json
{
  "id": "01a26963-bf59-746a-8a70-73f77e8909df",
  "eventId": "22222222-2222-4222-8222-222222222222",
  "status": "PENDING",
  "items": [
    {
      "tierId": "22222222-2222-4222-8222-000000000001",
      "tierName": "VIP",
      "quantity": 2,
      "unitPriceCents": 10000
    }
  ],
  "totalCents": 20000,
  "currency": "USD",
  "expiresAt": "2026-12-12T08:39:03.141Z",
  "holdRemainingMs": 300000,
  "createdAt": "2026-12-12T08:34:03.141Z",
  "confirmedAt": null,
  "paymentReference": null,
  "failureReason": null
}
```

`201 Created` with a `Location` header. Sending the same request again with the same key returns `200` with the same booking and `Idempotency-Replayed: true`.

`holdRemainingMs` is the time left on the hold, measured on the server's clock. A client should count down from it instead of comparing `expiresAt` with the device's clock, which may be wrong. The web app does.

**Pay**

```bash
curl -s -X POST http://localhost:8080/api/v1/bookings/$BOOKING_ID/pay \
  -H 'Content-Type: application/json' \
  -H 'X-User-Id: a11ce000-0000-4000-8000-000000000001' \
  -d '{ "paymentToken": "tok_approve" }'
```

`200` with the booking, now `CONFIRMED`. With `tok_decline`: `402 PAYMENT_DECLINED` and the booking becomes `PAYMENT_FAILED`. With `tok_timeout`: `503 PAYMENT_UNAVAILABLE` after 3 s and the booking stays `PENDING`.

**Errors**

Every error is an RFC 9457 problem document (`application/problem+json`) with a stable `code` to branch on and the `requestId` that also appears in the `X-Request-Id` header and the logs:

```json
{
  "type": "about:blank",
  "title": "Conflict",
  "status": 409,
  "code": "INSUFFICIENT_INVENTORY",
  "detail": "Not enough tickets are available.",
  "instance": "/api/v1/bookings",
  "requestId": "bd354cf9-c080-4233-9423-00f44e742549",
  "details": {
    "shortages": [
      {
        "tierId": "22222222-2222-4222-8222-000000000001",
        "tierName": "VIP",
        "requested": 2,
        "available": 1
      }
    ]
  }
}
```

| Status | Code                                             | Meaning                                                                                                                                         |
| ------ | ------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| 400    | `VALIDATION_FAILED`                              | The request is malformed. `errors` lists each problem with its path, for example `body.items.0.quantity`.                                       |
| 400    | `BAD_REQUEST`                                    | The body is not valid JSON.                                                                                                                     |
| 401    | `UNAUTHENTICATED`                                | `X-User-Id` is missing or not a UUID.                                                                                                           |
| 402    | `PAYMENT_DECLINED`                               | The payment was declined. The tickets were released.                                                                                            |
| 404    | `EVENT_NOT_FOUND`, `BOOKING_NOT_FOUND`           | No such concert, or no such booking for this user.                                                                                              |
| 404    | `NOT_FOUND`                                      | No such route.                                                                                                                                  |
| 409    | `INSUFFICIENT_INVENTORY`                         | Not enough tickets. `details.shortages` lists every tier that is short.                                                                         |
| 409    | `HOLD_EXPIRED`                                   | The hold ran out before payment.                                                                                                                |
| 409    | `BOOKING_NOT_PAYABLE`, `BOOKING_NOT_CANCELLABLE` | The booking is in a final state. `details.status` says which.                                                                                   |
| 413    | `PAYLOAD_TOO_LARGE`                              | The body exceeds 16 kB.                                                                                                                         |
| 422    | `TIER_NOT_FOUND`                                 | A tier is not part of the concert.                                                                                                              |
| 422    | `IDEMPOTENCY_KEY_REUSED`                         | The key was already used for a different order.                                                                                                 |
| 429    | `RATE_LIMITED`                                   | Too many requests from this user, or from this address when no valid `X-User-Id` is sent.                                                       |
| 500    | `INTERNAL_ERROR`                                 | An unexpected failure. The cause is logged under the `requestId` and never returned.                                                            |
| 503    | `SERVICE_BUSY`                                   | A lock or connection wait hit its deadline, or the database could not be reached. Retry with the same key: the request is applied at most once. |
| 503    | `PAYMENT_UNAVAILABLE`                            | The payment provider did not answer. The hold is kept.                                                                                          |
| 503    | `BOOKINGS_PAUSED`                                | New bookings are switched off (see [Operations](#operations)).                                                                                  |

## Running and developing locally

**Everything in Docker**

```bash
docker compose up --build                 # one API container
docker compose up --build --scale api=3   # three, load-balanced by nginx
docker compose down -v                    # stop and delete the database volume
```

**Development mode** (API and web app on the host with reload, databases in Docker). Requires Node 22.22+ and pnpm 10 (`corepack enable` provides it).

```bash
pnpm install
cp .env.example .env
docker compose up -d postgres redis
pnpm db:migrate
pnpm db:seed
pnpm dev          # API on http://localhost:3000, web app on http://localhost:5173
```

| Command                                      | What it does                                                                                          |
| -------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| `pnpm dev`                                   | API and web app with reload.                                                                          |
| `pnpm test`                                  | Unit tests for the API and the web app. No external services.                                         |
| `pnpm test:integration`                      | API integration and end-to-end tests on real PostgreSQL and Redis containers. Docker must be running. |
| `pnpm lint`, `pnpm typecheck`, `pnpm format` | ESLint (type-aware, strict), TypeScript, Prettier.                                                    |
| `pnpm build`                                 | Production builds of both apps.                                                                       |
| `pnpm db:migrate`, `pnpm db:seed`            | Apply migrations; insert the two demo concerts (idempotent).                                          |
| `pnpm db:reset`                              | Delete every booking and put all tickets back on sale.                                                |
| `pnpm demo:race`                             | The race demonstration against a running stack.                                                       |
| `pnpm --filter api db:generate`              | Generate a SQL migration after changing the schema.                                                   |

**Layout**

```
apps/api/src
  config/              validated environment
  common/              errors, HTTP plumbing (problem details, validation, rate limit), resilience
  infrastructure/      database, cache, metrics, feature flags, logging
  modules/catalog      concerts, tiers, stock (TicketInventory)
  modules/bookings     reservation, payment, cancellation, hold expiry, idempotency
  modules/payments     PaymentGateway port and the simulator
apps/api/test          integration and end-to-end tests, test support
apps/api/drizzle       SQL migrations
apps/web/src
  api/                 typed client for the API
  components/          app shell and small reusable UI components
  features/catalog     concert list, ticket selection, cart logic
  features/bookings    checkout, payment simulator, my bookings
  features/session     mock users
scripts/race-demo.mjs  the race demonstration
```

## Configuration

All configuration is environment variables, validated at start-up ([`env.ts`](apps/api/src/config/env.ts)). The API refuses to start, naming the variable, if one is missing or malformed.

| Variable                            | Default                 | Meaning                                                                                                   |
| ----------------------------------- | ----------------------- | --------------------------------------------------------------------------------------------------------- |
| `DATABASE_URL`                      | required                | PostgreSQL connection string.                                                                             |
| `REDIS_URL`                         | required                | Redis connection string.                                                                                  |
| `NODE_ENV`                          | `development`           | `development`, `test` or `production`.                                                                    |
| `PORT`                              | `3000`                  | API port.                                                                                                 |
| `LOG_LEVEL`                         | `info`                  | pino log level.                                                                                           |
| `CORS_ORIGINS`                      | `http://localhost:5173` | Comma-separated origins allowed to call the API from a browser.                                           |
| `API_DOCS_ENABLED`                  | `false`                 | Serve OpenAPI docs at `/api/docs`. Compose turns it on.                                                   |
| `TRUST_PROXY_HOPS`                  | `0`                     | Reverse proxies in front of the API, for correct client addresses.                                        |
| `DB_POOL_MAX`                       | `10`                    | Connections per API instance.                                                                             |
| `DB_CONNECTION_TIMEOUT_MS`          | `3000`                  | Longest wait for a free pooled connection.                                                                |
| `DB_STATEMENT_TIMEOUT_MS`           | `5000`                  | Longest single statement, enforced by PostgreSQL. The client gives up 1 s later if no answer came at all. |
| `DB_LOCK_TIMEOUT_MS`                | `3000`                  | Longest wait for a row lock.                                                                              |
| `DB_IDLE_IN_TRANSACTION_TIMEOUT_MS` | `10000`                 | Kills a transaction that stops making progress.                                                           |
| `REDIS_COMMAND_TIMEOUT_MS`          | `150`                   | Longest wait for a Redis command.                                                                         |
| `CATALOG_CACHE_TTL_SECONDS`         | `60`                    | Cache lifetime of concerts and tiers.                                                                     |
| `AVAILABILITY_CACHE_TTL_SECONDS`    | `5`                     | Cache lifetime of availability.                                                                           |
| `HOLD_TTL_SECONDS`                  | `300`                   | How long a hold lasts.                                                                                    |
| `HOLD_SWEEP_INTERVAL_MS`            | `5000`                  | How often expired holds are released. `0` turns the in-process job off.                                   |
| `MAX_TICKETS_PER_TIER`              | `8`                     | Most tickets of one tier in one booking.                                                                  |
| `PAYMENT_TIMEOUT_MS`                | `3000`                  | Longest wait for the payment provider.                                                                    |
| `RATE_LIMIT_WINDOW_SECONDS`         | `60`                    | Rate-limit window.                                                                                        |
| `RATE_LIMIT_MAX_REQUESTS`           | `300`                   | Reads per user per route per window. Callers without a valid user id are counted by address.              |
| `BOOKING_RATE_LIMIT_MAX_REQUESTS`   | `30`                    | Writes per user per route per window.                                                                     |

Compose also reads `WEB_PORT`, `POSTGRES_HOST_PORT`, `REDIS_HOST_PORT`, `POSTGRES_USER`, `POSTGRES_PASSWORD` and `POSTGRES_DB`.

## Testing

```bash
pnpm test               # 151 unit tests: 79 API, 72 web
pnpm test:integration   # 146 integration and end-to-end tests (Docker must be running)
```

Integration tests start throwaway PostgreSQL and Redis containers with Testcontainers, apply the real migrations, and run the real application module. Nothing in the booking path is mocked.

| Suite                                                                                                                            | What it proves                                                                                                                                                                                                                                      |
| -------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [`reservation-concurrency`](apps/api/test/integration/reservation-concurrency.test.ts)                                           | Simultaneous buyers cannot oversell; no deadlocks; the stock invariant holds.                                                                                                                                                                       |
| [`reservation-idempotency`](apps/api/test/integration/reservation-idempotency.test.ts)                                           | A retry returns the original booking and takes stock once, including 20 identical requests at once and a retry after the tier sold out.                                                                                                             |
| [`reservation-rollback`](apps/api/test/integration/reservation-rollback.test.ts)                                                 | A short tier changes nothing. A database failure after the stock decrement (raised by a trigger) rolls the stock back, and the same key then succeeds.                                                                                              |
| [`payment`](apps/api/test/integration/payment.test.ts)                                                                           | Approve, decline, timeout, double payment, 10 payments at once, a hold expiring or being cancelled mid-payment (refund), the circuit breaker.                                                                                                       |
| [`cancellation`](apps/api/test/integration/cancellation.test.ts), [`hold-expiry`](apps/api/test/integration/hold-expiry.test.ts) | Tickets are released exactly once when cancellations, sweeps and each other race.                                                                                                                                                                   |
| [`database-schema`](apps/api/test/integration/database-schema.test.ts)                                                           | The constraints reject bad rows; the seed is idempotent.                                                                                                                                                                                            |
| `test/e2e/*`                                                                                                                     | The HTTP contract: status codes, problem documents, validation, rate limiting, the kill switch, metrics, 50 simultaneous HTTP bookings, booking with Redis unreachable, a database connection killed mid-reservation, an exhausted connection pool. |
| API unit tests                                                                                                                   | Circuit breaker, timeouts, cache fail-open and single-flight, feature flag, error mapping, environment parsing, request fingerprint.                                                                                                                |
| Web tests                                                                                                                        | Cart arithmetic, the API client, idempotency-key reuse, the hold countdown, and the ticket selection, checkout and bookings pages against a mocked API.                                                                                             |

Every concurrency test finishes by asserting the conservation law `available + held + sold = capacity` for every tier.

## Decisions and trade-offs

| Decision            | Chosen                                                             | Alternatives and why not                                                                                                                                                                                                                                                                                                                                                                                                                              |
| ------------------- | ------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Inventory model     | A stock counter per tier                                           | **One row per ticket** claimed with `FOR UPDATE SKIP LOCKED` removes the single hot row and gives tickets an identity, which seat selection would need. It costs more rows and writes, availability becomes a `COUNT`, and two multi-ticket buyers racing for the last few tickets can both fail. Tickets in a tier are interchangeable here, so the counter is the simplest correct model. It is the first thing to revisit at very high contention. |
| Concurrency control | Pessimistic row locks under `READ COMMITTED`                       | **Optimistic versioning** makes most contenders fail and retry exactly when contention is highest. **`SERIALIZABLE`** is correct but needs retry loops. A **Redis counter** is fast but makes Redis a second source of truth that must be reconciled with PostgreSQL.                                                                                                                                                                                 |
| Booking flow        | Hold, then pay                                                     | **One step** (book and charge in one transaction) is simpler but keeps a transaction open across a payment call, which does not survive a real provider.                                                                                                                                                                                                                                                                                              |
| Idempotency storage | PostgreSQL, same transaction as the booking                        | **Redis** would be faster but cannot commit atomically with the booking, which reintroduces the window idempotency is meant to close.                                                                                                                                                                                                                                                                                                                 |
| Hold expiry         | Periodic sweep with `SKIP LOCKED`, plus "overdue reads as expired" | A **delayed queue** or **Redis key expiry** adds infrastructure and a second clock. The sweep keeps PostgreSQL the only authority on time and is safe to run on every instance. Cost: an expired hold's tickets return up to one sweep interval late.                                                                                                                                                                                                 |
| Cache               | Cache-aside, short TTL plus invalidation, never on the write path  | **Write-through** couples booking latency to Redis.                                                                                                                                                                                                                                                                                                                                                                                                   |
| Service shape       | Modular monolith                                                   | **Microservices** would make the booking a distributed transaction.                                                                                                                                                                                                                                                                                                                                                                                   |
| Framework           | NestJS 12                                                          | Modules and dependency injection give the boundaries; v12 validates Zod schemas natively and generates OpenAPI from them.                                                                                                                                                                                                                                                                                                                             |
| ORM                 | Drizzle on a plain `pg` pool                                       | **Prisma** has no `FOR UPDATE` in its query API, so the critical path would be raw strings. **TypeORM** has weaker typing and more implicit behaviour. Drizzle keeps locking SQL explicit and typed, and migrations are plain SQL.                                                                                                                                                                                                                    |
| Configuration       | A small typed `Env` provider parsed by Zod                         | `@nestjs/config` would also work; a plain typed object is easier to override in tests and has no stringly-typed lookups.                                                                                                                                                                                                                                                                                                                              |
| Live availability   | Poll every 5 s                                                     | **WebSockets or SSE** scale the display better at very high concurrency but add connection state. Polling a cached endpoint is enough here.                                                                                                                                                                                                                                                                                                           |
| Rate limiting       | In-process, per user and route                                     | Counters are per instance. Production puts the first limit at the edge.                                                                                                                                                                                                                                                                                                                                                                               |
| Migrations          | Forward-only SQL, run by a one-off job                             | The API never migrates itself, so several replicas cannot race to do it.                                                                                                                                                                                                                                                                                                                                                                              |
| TypeScript          | 6.0                                                                | 7.0 is current, but type-aware ESLint and the NestJS tooling do not support it yet.                                                                                                                                                                                                                                                                                                                                                                   |

## Scaling and availability strategy

The assignment asks how this design would reach about 1,000,000 daily users, 50,000 concurrent users, a booking p95 under 500 ms, and 99.99% availability for users around the world. None of the infrastructure below is built here; the table at the end separates what is implemented from what is proposed.

### The shape of the load

- **Reads dominate.** 50,000 concurrent users watching availability, each polling every 5 s, is about 10,000 requests per second of reads. Page loads and catalog requests add to that.
- **Writes are bounded by inventory, not by users.** A concert with 50,000 tickets at 2.5 tickets per order is 20,000 orders in total. Even sold in one minute that is about 330 orders per second.
- **Contention is concentrated.** Those orders all want the same few tier rows.

So the plan is: serve reads from caches, keep the write path short and admit buyers to it at a rate it can sustain.

### Proposed production topology

```mermaid
flowchart TB
  users["Users worldwide"]
  cdn["CDN and WAF<br/>static app, cached catalog, rate limits"]
  queue["Virtual waiting room<br/>(edge)"]
  lb["Load balancer<br/>health checks, connection draining"]

  subgraph region["Write region, three availability zones"]
    api["API containers<br/>autoscaled, stateless"]
    pooler["Connection pooler<br/>PgBouncer or RDS Proxy"]
    primary[("PostgreSQL primary")]
    standby[("Synchronous standby<br/>other zone, automatic failover")]
    replicas[("Read replicas")]
    redis[("Redis<br/>primary and replica")]
  end

  dr[("Cross-region replica<br/>and backups")]

  users --> cdn --> queue --> lb --> api
  api --> pooler --> primary
  primary --- standby
  primary -.-> replicas
  api -.-> replicas
  api -.-> redis
  primary -.-> dr
```

### Horizontal scaling and load balancing

The API holds no session or request state: identity arrives with each request, holds and idempotency keys live in PostgreSQL, the cache in Redis. Any instance can serve any request, so the API scales by adding containers behind a load balancer and autoscaling on CPU and request rate. `docker compose up --scale api=3` shows this locally, and the race demo passes across the three.

The load balancer uses `/health/ready` (PostgreSQL reachable) to decide whether an instance receives traffic and `/health/live` to decide whether to restart it. On `SIGTERM` an instance stops accepting connections, finishes in-flight requests, lets a running sweep finish, then closes its pool, so deploys drop no requests. Keep-alive on the API (65 s) outlasts a typical load balancer idle timeout (60 s), so the balancer never reuses a connection the API has closed.

The two pieces of in-process state are deliberately the kind that tolerate being per instance: rate-limit counters and circuit breakers. At scale the rate limit moves to the edge.

### Database connections and pooling

Each instance keeps a small pool (10). PostgreSQL does not scale by connection count, so beyond a few dozen instances a transaction-mode pooler (PgBouncer, RDS Proxy) multiplexes thousands of client connections onto a hundred or so server connections. One consequence: session settings do not survive transaction pooling, so the timeouts this code sets per connection would move to role defaults (`ALTER ROLE ... SET lock_timeout`).

A short pool is also load shedding. When all connections are busy, new work waits at most 3 s and then fails with `503`, instead of queueing without bound inside the database.

### Caching and the CDN

- The React build is static files with content-hashed names: served from a CDN, cached for a year.
- Catalog responses already carry `Cache-Control: public, max-age=60`, so the CDN absorbs nearly all catalog traffic.
- Availability is the hot dynamic read. It is already cached in Redis for 5 s with one database query per key per instance per refresh. At 10,000 requests per second it would also be micro-cached at the edge for 1 to 2 seconds, or pushed over server-sent events instead of polled.
- The displayed count may be a few seconds old. That is acceptable because it is never used to decide a booking.

### Read replicas

Read-only queries (catalog on a cache miss, "my bookings") can go to replicas. Replication lag is handled by design rather than by hoping it is small: a buyer's own booking is returned in the write response and read from the primary on the checkout page, and availability is cached anyway. Replicas are never used inside the reservation transaction.

### The single-row lock, and what comes after it

All bookings for one tier queue on one row lock. Measured on a laptop (Docker Desktop, three API containers behind nginx):

| Scenario                                   | Booking latency                        |
| ------------------------------------------ | -------------------------------------- |
| One buyer at a time                        | p50 about 5 ms, p95 about 8 ms         |
| 64 buyers for one tier at the same instant | p95 between 130 and 250 ms across runs |

In the burst, each transaction held the lock for 2 to 4 ms, which is roughly 250 to 500 bookings per second per tier on one small machine. That covers the 330 orders per second above when spread over tiers, but it is the first limit an extreme on-sale would hit. In order of cost:

1. **Keep the lock short** (done): five statements plus one per tier, no network call inside, payment outside.
2. **Admit buyers at a sustainable rate** with a waiting room (below), so the lock queue stays short and latency stays inside the budget.
3. **Fail fast when sold out**: read the stock without a lock first and reject hopeless requests before they queue. The locked check stays the authority.
4. **Split the row**: divide a tier's stock into K buckets, or move to one row per ticket with `SKIP LOCKED`. Either multiplies lock parallelism.
5. **Single writer per concert**: route reservations through a queue partitioned by concert and apply them serially without lock contention. This changes the API to asynchronous confirmation.

### Booking p95 under 500 ms

| Step                                                                                                    | Budget                                                               |
| ------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| Client to edge, edge to the write region (one round trip on a warm connection)                          | 20 to 200 ms depending on distance                                   |
| Load balancer and API                                                                                   | about 5 ms                                                           |
| Reservation transaction (8 to 10 round trips inside one zone, plus a synchronous commit to the standby) | 5 to 15 ms                                                           |
| Waiting for the tier lock                                                                               | kept under about 100 ms by admission control                         |
| **Total**                                                                                               | **about 50 ms nearby, 150 to 350 ms from the far side of the world** |

The deadlines in this code (3 s for a lock, 3 s for a connection) are guard rails that shed load, not the expected path. The `http_request_duration_seconds` histogram, labelled by route, is what the p95 objective would be measured and alerted on.

### 99.99% availability

Four nines is about 4.4 minutes of downtime a month. That rules out any single point of failure and any manual recovery.

| Failure                      | Design response                                                                                                                                                                                                                                                                                                                                                                                  |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| An API instance dies         | At least three instances across three zones. The load balancer stops routing to it within seconds and the orchestrator replaces it (Compose here: `restart: on-failure`). Clients retry; retries are safe because of idempotency.                                                                                                                                                                |
| An availability zone is lost | Instances in the other zones carry on. PostgreSQL fails over to its synchronous standby in another zone with no committed data lost.                                                                                                                                                                                                                                                             |
| PostgreSQL primary fails     | Automatic failover, typically under a minute. During it bookings answer `503` and are retried with the same key (implemented and tested: while the database is unreachable or its connections drop, requests answer `503 SERVICE_BUSY` with `Retry-After`, and the instance stays up and reconnects). Each failover spends a real share of the monthly budget, so it must be rare and rehearsed. |
| Redis is down                | The API serves from PostgreSQL (implemented and tested). Slower reads, no outage.                                                                                                                                                                                                                                                                                                                |
| The payment provider is down | The circuit opens, payments answer `503`, holds are kept (implemented). Hold times could be extended automatically during an incident.                                                                                                                                                                                                                                                           |
| A traffic surge              | Edge rate limits, the waiting room, short pools and deadlines shed load early instead of collapsing.                                                                                                                                                                                                                                                                                             |
| A bad release                | Rolling or blue-green deploys gated on health checks. Migrations are backward compatible (expand, migrate, contract) and run as a separate job before the new code, as the `migrate` service does here. Risky paths ship behind a flag: the booking kill switch in this repository is the minimal form of that.                                                                                  |
| A whole region is lost       | See disaster recovery.                                                                                                                                                                                                                                                                                                                                                                           |

### Global users

Inventory needs one authority, so each concert has a **home region** holding the primary for its data, ideally near its audience. Reads are served from the edge everywhere. A booking from another continent pays one long round trip, which the budget above allows.

Alternatives, with their costs:

- **A globally distributed SQL database** (Spanner, CockroachDB, Aurora DSQL) removes the routing question but pays cross-region consensus on every commit and costs more to run.
- **Regional allocations** (each region sells from its own share of the stock) keep writes local but strand inventory and need rebalancing.

In the app, prices are always USD and formatted in the viewer's locale, and concert times are shown in the viewer's own time zone with the zone named (implemented).

### Disaster recovery

- Continuous WAL archiving for point-in-time recovery, with a recovery point of at most a few minutes. Daily snapshots copied to a second region.
- An asynchronous cross-region replica that can be promoted, with a recovery time of minutes and a recovery point of seconds.
- Restores and regional failover rehearsed on a schedule, because an untested backup is not a backup.
- After a failover, clients simply retry. Idempotency keys and time-limited holds mean a replayed request cannot double-book and an orphaned hold releases itself.

### Virtual waiting room

At an on-sale, far more people arrive than the booking path should admit at once.

1. Arrivals get a signed queue token carrying their position. Positions come from a counter in Redis or a managed product at the edge.
2. An admission controller advances "now serving up to position N" at a rate matched to booking throughput, for example 200 buyers per second.
3. The waiting page is static, served from the CDN, and polls a tiny cached status endpoint, so waiting users cost almost nothing.
4. An admitted buyer receives a short-lived signed pass. The booking endpoint checks the signature, which needs no database or Redis call.
5. Fairness is first come, first served, or a lottery among those present when sales open. Bots are handled at the edge and by per-account limits.

The booking code does not change. The waiting room only decides who may call it and when.

### Observability

Implemented: structured JSON logs carrying a request id that is also returned to the client, and Prometheus metrics for the business events (`bookings_reserved_total`, `bookings_rejected_total{reason}`, `bookings_confirmed_total`, `payments_declined_total`, `booking_holds_released_total{outcome}`, `idempotent_replays_total`, `cache_requests_total{result}`) and request latency.

Proposed: alerts on bookings per minute dropping, on `bookings_rejected_total{reason="ERROR"}` rising, on booking p95, on expiry releases spiking, and on replication lag; distributed tracing; dashboards per concert during an on-sale. Alerts watch what customers experience, not CPU.

### Implemented versus proposed

| Capability                        | In this repository                                        | Proposed for production                            |
| --------------------------------- | --------------------------------------------------------- | -------------------------------------------------- |
| No overselling under concurrency  | Yes: row locks, guarded writes, CHECK constraint, tested  |                                                    |
| Idempotent bookings               | Yes                                                       |                                                    |
| Stateless API, horizontal scaling | Yes, shown with `--scale api=3` behind nginx              | Autoscaling group or Kubernetes across three zones |
| Load balancing and health checks  | nginx, `/health/live`, `/health/ready`, graceful shutdown | Managed load balancer                              |
| Connection pooling and deadlines  | Yes, per instance                                         | PgBouncer or RDS Proxy                             |
| Redis caching, fail-open          | Yes                                                       | Managed Redis with a replica                       |
| CDN, edge caching                 | Cache headers only                                        | CDN and WAF                                        |
| Read replicas                     | No                                                        | Yes                                                |
| Multi-AZ database, failover       | No. The API's side is done: `503` and reconnect           | Yes                                                |
| Multi-region, disaster recovery   | No                                                        | Yes                                                |
| Virtual waiting room              | No                                                        | Yes                                                |
| Rate limiting                     | In-process                                                | At the edge, shared store                          |
| Metrics                           | Yes                                                       | Dashboards, alerts, tracing                        |
| Kill switch                       | Yes (Redis flag)                                          | A feature-flag service                             |
| Authentication                    | Mocked (`X-User-Id`)                                      | Real identity                                      |
| Payments                          | Simulated                                                 | A real provider with webhook reconciliation        |

## Operations

**Health**

- `GET /health/live`: the process is up. Checks no dependency.
- `GET /health/ready`: `200` when PostgreSQL answers, `503` otherwise. Redis is reported as `up` or `degraded` and never makes the instance unready.

Both are for the platform. The container health check calls them, and a load balancer would. nginx does not route them and they are not in the OpenAPI document.

**Metrics.** `GET /metrics` in Prometheus format. nginx does not route it, so it is reachable only inside the network:

```bash
docker compose exec api wget -qO- http://127.0.0.1:3000/metrics | grep '^bookings_'
```

**Pause bookings without a deploy.** The `bookings.reserve` flag lives in Redis. Every instance picks up a change within 5 seconds. The catalog stays available while bookings answer `503 BOOKINGS_PAUSED`. The values `off`, `false` and `0` pause bookings; any other value, or no key, means on.

```bash
docker compose exec redis redis-cli SET flag:bookings.reserve off   # pause
docker compose exec redis redis-cli DEL flag:bookings.reserve       # resume
```

**Deadlines.** Every call that leaves the process has one:

| Call                                       | Deadline               |
| ------------------------------------------ | ---------------------- |
| Waiting for a pooled database connection   | 3 s                    |
| A database statement                       | 5 s                    |
| A database call that gets no answer at all | 6 s (client side)      |
| A row lock                                 | 3 s                    |
| An idle transaction                        | 10 s                   |
| A Redis command                            | 150 ms                 |
| The payment provider                       | 3 s                    |
| An HTTP request to the API                 | 30 s (headers 15 s)    |
| nginx to the API                           | connect 2 s, read 15 s |
| A request from the browser                 | 10 s                   |

**Security**

- Strict request validation with Zod: unknown fields are rejected, quantities are bounded, ids are UUIDs, bodies are capped at 16 kB.
- All SQL is parameterised through Drizzle.
- A booking can only be read, paid for or cancelled by the user who made it.
- Security headers on API responses and on the static app, a CORS allowlist, and no stack traces or internal messages in error responses. HSTS is left to whatever terminates TLS; this stack serves plain HTTP on localhost.
- Logs carry the request id, method, path and status. Headers and bodies are not logged.
- Containers run as non-root users. No secrets are committed; `.env` is ignored by git.

## Known limitations and future work

- **Identity is mocked.** `X-User-Id` is trusted, so it is not a security boundary, and the per-user rate limit can be evaded by changing it. For the same reason there is no cap on how many holds one user can have open; with real accounts that cap belongs next to the per-booking limit.
- **Payment is simulated.** With a real provider, a crash between an approved charge and the confirming write would leave a charged buyer with a booking that later expires. So would a charge that the provider approves after this API's 3 s deadline has already answered `503`, if the buyer never retries. Closing both needs the provider's webhooks and a reconciliation job keyed on the booking id. A failed refund is currently only logged.
- **Expired tickets return with a delay** of up to one sweep interval (5 s), plus the time to work through a backlog.
- **The stock counter is one row per tier.** See [the single-row lock](#the-single-row-lock-and-what-comes-after-it) for the limit and the way past it. There is no seat selection.
- **Rate limits and circuit breakers are per instance.**
- **The kill-switch flag is not durable.** Redis runs without persistence here, so a Redis restart resets the flag to "on".
- **Pausing bookings also rejects retries.** The kill switch is checked before the idempotency lookup, so a retry of a request that had already succeeded gets `503` until bookings resume.
- **A lapsed hold can still be cancelled until the sweep reaches it.** It then reads `CANCELLED` instead of `EXPIRED`. Either way its tickets are released exactly once.
- **Past concerts are neither hidden nor closed for booking.** The two seeded concerts are in 2027.
- **Readiness shares the request pool.** An instance whose connections are all busy reports itself unready for a moment. That sheds load, but under a surge it can take busy instances out of rotation together; a dedicated connection for the probe avoids it.
- **Shutdown waits for idle keep-alive connections** opened by clients that call the API directly, for up to the keep-alive timeout. nginx opens a new connection per request, so the Compose stack is not affected; production relies on the load balancer draining connections.
- **Availability is polled** every 5 s rather than pushed.
- **"My bookings" is not paginated** (newest 50).
- **There is no admin API.** Concerts, tiers and prices come from the seed.
- **Migrations are forward-only.**
- **No automated browser tests.** The pages are covered by component tests against a mocked API and by the manual walkthrough above.
