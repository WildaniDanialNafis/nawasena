# D1 Runtime Access Contract

**Status:** database query contract added; OpenNext runtime binding is not yet wired into the application.  
**Implementation:** `lib/d1.ts`  
**Target adapter:** `@opennextjs/cloudflare` + Cloudflare Workers D1 binding.

## 1. Runtime decision

Use OpenNext's request-scoped `getCloudflareContext()` to retrieve the Worker environment:

```ts
import { getCloudflareContext } from "@opennextjs/cloudflare";
import { requireD1 } from "@/lib/d1";

export function getRequestD1() {
  const { env } = getCloudflareContext();
  return requireD1(env);
}
```

This is the intended shape for dynamic Route Handlers. For static-generation contexts, OpenNext documents the asynchronous form:

```ts
const { env } = await getCloudflareContext({ async: true });
```

Nawasena's database-backed APIs are request-time endpoints and must use the incoming request's environment. Do not capture D1 at module initialization and do not store a D1 binding/client in `globalThis`. Cloudflare Worker bindings are request/runtime context capabilities, not long-lived TCP connections.

Official references:
- OpenNext bindings: https://opennext.js.org/cloudflare/bindings
- OpenNext local development: https://opennext.js.org/cloudflare/howtos/dev-deploy
- Cloudflare D1 Worker API: https://developers.cloudflare.com/d1/worker-api/d1-database/

## 2. Query contract

`lib/d1.ts` defines the minimal structural types and helpers:

| Export | Responsibility |
|---|---|
| `D1Database` | Structural contract for the D1 binding's `prepare`, `batch`, and `exec`. |
| `D1PreparedStatement` | Bound prepared statement methods: `first`, `all`, `run`, and `raw`. |
| `NawasenaCloudflareEnv` | Worker environment contract containing `DB`. |
| `requireD1(env)` | Fails closed if the expected binding is absent. |
| `d1Statement(db, sql, values)` | Creates a prepared statement and binds values. |
| `d1All(db, sql, values)` | Returns rows from a D1 `all()` query. |
| `d1First(db, sql, values)` | Returns one row or `null`. |
| `d1Run(db, sql, values)` | Runs a write and checks the D1 result. |
| `d1Batch(db, statements)` | Runs an ordered atomic batch and checks every result. |

All user-provided values must be passed as bind parameters. Dynamic SQL identifiers (such as column names or sort directions) must be selected from explicit allowlists; they cannot be safely bound as values.

## 3. Transaction contract

D1 owns transaction control for Worker binding operations. To commit multiple SQL statements atomically, prepare each statement and submit them through `DB.batch([...])`. D1 executes them in order in one SQLite transaction and commits them together. If a statement fails, the batch is rolled back.

Do not send `BEGIN`, `COMMIT`, `ROLLBACK`, `SAVEPOINT`, or similar transaction-control SQL through the Worker binding. Do not emulate MySQL `PoolConnection` transactions or `SELECT ... FOR UPDATE`.

Official references:
- D1 batch API: https://developers.cloudflare.com/d1/worker-api/d1-database/
- D1 transaction statements: https://developers.cloudflare.com/d1/sql-api/sql-statements/

A batch is an atomicity primitive, not automatically a correct booking-concurrency algorithm. Booking overlap protection still needs a database-enforced or otherwise proven serializable strategy and a deployed staging race test.

## 4. Next integration steps

1. Add `@opennextjs/cloudflare` and Wrangler using the package manager; commit the generated lockfile, never hand-edit it.
2. Add OpenNext development initialization to `next.config.ts` and add Wrangler/OpenNext configuration for the D1 binding.
3. Generate Worker binding types using `wrangler types --env-interface CloudflareEnv` and reconcile generated types with the minimal application contract.
4. Add a small `lib/d1-context.ts` adapter that calls `getCloudflareContext()` and delegates to `requireD1`.
5. Convert `/api/health` first as the vertical-slice integration test; build and run it under both OpenNext preview and local D1.
6. Convert shared authentication and audit only after health proves request-scoped binding access.
7. Add D1 integration tests for prepared queries, batch rollback, foreign keys, unique indexes, and booking/payment invariants.

## 5. Current limitations

- `lib/d1.ts` is a query contract and helper layer; it is not yet connected to the Worker request context.
- The current application routes still import `mysql2/promise` and use the MySQL pool.
- No Wrangler config, D1 binding, OpenNext package installation, or generated Worker type file has been committed yet.
- No Cloudflare build, Worker preview, or D1 integration test has been run.
- Do not remove `mysql2` yet: local operational scripts and the isolated MySQL research V4 suite still depend on it. Runtime imports will be removed route-by-route after each D1 vertical slice passes.
