# D1 Runtime Access Contract

**Status:** D1 query helpers and Cloudflare environment configuration scaffold added. OpenNext runtime binding is not yet wired into the application.  
**Implementation:** `lib/d1.ts`  
**Configuration:** `wrangler.jsonc`, `open-next.config.ts`  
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

1. Install `@opennextjs/cloudflare` and Wrangler using npm and commit the generated lockfile. Do not hand-edit the lockfile.
2. Add `initOpenNextCloudflareForDev()` to `next.config.ts` after the adapter dependency is installed.
3. Configure real staging and production D1 database IDs in `wrangler.jsonc`; the committed values are intentional placeholders.
4. Generate Worker binding types with `wrangler types --env-interface CloudflareEnv`.
5. Add a request-scoped `lib/d1-context.ts` adapter using `getCloudflareContext()`.
6. Convert `/api/health` first as the vertical-slice integration test; build and run it under OpenNext preview with local D1.
7. Convert shared authentication and audit only after health proves request-scoped binding access.
8. Add D1 integration tests for prepared queries, batch rollback, foreign keys, unique indexes, and booking/payment invariants.

## 5. Current limitations

- `lib/d1.ts` is a query contract and helper layer; it is not yet connected to the Worker request context.
- The current application routes still import `mysql2/promise` and use the MySQL pool.
- The Wrangler/OpenNext configuration files are scaffolds. The D1 IDs must be replaced after the two Cloudflare databases are created.
- The OpenNext and Wrangler packages have not yet been installed, and `package.json` / `package-lock.json` remain unchanged.
- `next.config.ts` does not yet import the OpenNext dev initializer.
- No generated Worker type file has been committed yet.
- No Cloudflare build, Worker preview, or D1 integration test has been run.
- Do not remove `mysql2` yet: local operational scripts and the isolated MySQL research V4 suite still depend on it. Runtime imports will be removed route-by-route after each D1 vertical slice passes.
