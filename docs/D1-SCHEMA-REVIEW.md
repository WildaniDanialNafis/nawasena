# D1 schema review — Phase 1

Status: schema syntax smoke-tested with SQLite; not yet validated in Cloudflare D1 or against every application query.

## Source-of-truth inputs reviewed

- `db/schema.sql`: users, rooms, bookings and booking interval constraint.
- `db/rbac-schema.sql`: user credentials/status, roles, permissions, assignments, sessions, login attempts and audit logs.
- `MIDTRANS-PAYMENT-SCHEMA.sql`: payment transaction ledger and active-pending uniqueness invariant.
- `GUEST-EXPERIENCE-SCHEMA.sql`: guest feedback.
- Existing D1 baseline: `db/d1/migrations/0001_initial_schema.sql`.

## Table coverage

| Table | Source | D1 baseline | Review |
|---|---|---|---|
| users | db/schema.sql + RBAC migration | Yes | password_hash/status added |
| rooms | db/schema.sql | Yes | capacity/status checks included |
| bookings | db/schema.sql | Yes | FK and check_out > check_in retained |
| roles | RBAC migration | Yes | unique code/status |
| permissions | RBAC migration | Yes | unique code/status |
| user_roles | RBAC migration | Yes | composite primary key/FKs |
| role_permissions | RBAC migration | Yes | composite primary key/FKs |
| user_sessions | RBAC migration | Yes | unique 64-char token hash |
| user_login_attempts | RBAC migration | Yes | case-insensitive email key |
| audit_logs | RBAC migration | Yes | metadata stored as validated JSON text |
| payment_transactions | Midtrans schema | Yes | pending-payment partial unique index |
| guest_feedback | Guest schema | Yes | unique booking feedback and status/rating checks |

## Important parity decisions

### Payment ledger

The MySQL payment schema uses a generated `active_booking_id` column and unique index. The D1 schema expresses the same invariant using a partial unique index:

```sql
CREATE UNIQUE INDEX uq_payment_transactions_active_booking
  ON payment_transactions(booking_id) WHERE status = 'pending';
```

This is an intentional SQLite-compatible alternative. Before data import, detect and reconcile multiple pending rows per booking after checking their status with Midtrans. Never delete or cancel payment rows automatically.

The D1 schema currently adds a foreign key from payment_transactions.booking_id to bookings.id. The legacy MySQL payment table intentionally omitted this FK for compatibility with older research schemas. This stricter D1 constraint is acceptable only for the hosted application database after orphan rows are checked during migration. The research MySQL schema remains unchanged.

### Guest feedback

The original guest feedback schema did not declare foreign keys. D1 adds references to bookings and users, which improves integrity but requires pre-migration orphan checks. Confirm this against the production data before import.

### Booking interval

The schema checks `check_out > check_in` and indexes room/date fields. It does not by itself prevent overlapping bookings. The concurrency-safe booking write path is a separate application-level deliverable and must be proven against D1 staging.

### Timestamps and JSON

- MySQL TIMESTAMP/DATETIME values become ISO-like TEXT values in D1. Runtime code must normalize read/write formats consistently (UTC).
- MySQL JSON becomes TEXT guarded by `json_valid`.
- MySQL ON UPDATE CURRENT_TIMESTAMP has no direct D1 column default equivalent. Runtime update statements must set `updated_at` explicitly or a carefully tested trigger must be introduced.

## Validation performed

The full D1 migration SQL was executed against Python's built-in SQLite engine in an in-memory database with foreign keys enabled. It created all 13 application tables plus SQLite's internal sequence table and inserted the migration marker successfully.

This validates core SQLite DDL syntax only. It does **not** validate:
- Cloudflare D1-specific behaviour/runtime limits;
- compatibility with every current application query;
- foreign-key/orphan data in an existing MySQL database;
- booking concurrency under real Worker load;
- Next.js/OpenNext deployment compatibility.

## Required before migration scripts are run against real data

1. Inspect production MySQL row counts and orphan references.
2. Find duplicate pending payment rows per booking and reconcile against Midtrans.
3. Audit timestamp formats and timezone assumptions.
4. Confirm every runtime query and result mapping against D1.
5. Apply migration to a disposable local D1 database and staging D1 before any production database.
