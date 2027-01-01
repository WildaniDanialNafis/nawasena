-- Reconcile the application migration ledger without modifying historical migrations.
-- Migration 0002 has already run earlier in the ordered migration sequence.
INSERT OR IGNORE INTO schema_migrations(version) VALUES
  ('0002_booking_night_claims'),
  ('0006_reconcile_booking_claims_ledger');
