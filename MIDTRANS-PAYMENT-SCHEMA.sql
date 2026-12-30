-- Nawasena Stay: isolated Midtrans transaction ledger (Sandbox development only).
-- Deliberately avoids a foreign key to bookings so it can be installed against
-- existing research databases whose legacy bookings.id type may differ.
-- The payment API validates booking existence and eligibility server-side.
USE hotel_booking;

CREATE TABLE IF NOT EXISTS payment_transactions (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  booking_id BIGINT UNSIGNED NOT NULL,
  order_id VARCHAR(50) NOT NULL,
  amount BIGINT UNSIGNED NOT NULL,
  currency CHAR(3) NOT NULL DEFAULT 'IDR',
  status ENUM('pending', 'paid', 'cancelled', 'expired', 'failed', 'refunded', 'partially_refunded') NOT NULL DEFAULT 'pending',
  active_booking_id BIGINT UNSIGNED GENERATED ALWAYS AS (CASE WHEN status = 'pending' THEN booking_id ELSE NULL END) STORED,
  provider_status VARCHAR(32) NULL,
  requested_payment_method VARCHAR(32) NOT NULL DEFAULT 'all',
  payment_type VARCHAR(40) NULL,
  transaction_id VARCHAR(100) NULL,
  snap_token VARCHAR(255) NULL,
  redirect_url VARCHAR(500) NULL,
  expires_at DATETIME NULL,
  paid_at DATETIME NULL,
  last_checked_at DATETIME NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_payment_transactions_order_id (order_id),
  KEY ix_payment_transactions_booking (booking_id, id),
  UNIQUE KEY uq_payment_transactions_active_booking (active_booking_id),
  KEY ix_payment_transactions_status (status)
) ENGINE=InnoDB
  DEFAULT CHARACTER SET utf8mb4
  COLLATE utf8mb4_0900_ai_ci;


-- Idempotent upgrade for installations created before v7.2.0.
SET @nawasena_has_requested_method = (
  SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'payment_transactions'
    AND COLUMN_NAME = 'requested_payment_method'
);
SET @nawasena_payment_method_ddl = IF(
  @nawasena_has_requested_method = 0,
  'ALTER TABLE payment_transactions ADD COLUMN requested_payment_method VARCHAR(32) NOT NULL DEFAULT ''all'' AFTER provider_status',
  'SELECT 1'
);
PREPARE nawasena_payment_method_stmt FROM @nawasena_payment_method_ddl;
EXECUTE nawasena_payment_method_stmt;
DEALLOCATE PREPARE nawasena_payment_method_stmt;

-- Upgrade older payment ledgers: the original v7.1 table did not have the generated
-- active_booking_id column or its unique index. Without this guard, two concurrent
-- checkout requests could create multiple payable pending transactions for one booking.
SET @nawasena_has_active_booking_id = (
  SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'payment_transactions'
    AND COLUMN_NAME = 'active_booking_id'
);
SET @nawasena_active_booking_ddl = IF(
  @nawasena_has_active_booking_id = 0,
  'ALTER TABLE payment_transactions ADD COLUMN active_booking_id BIGINT UNSIGNED GENERATED ALWAYS AS (CASE WHEN status = ''pending'' THEN booking_id ELSE NULL END) STORED AFTER status',
  'SELECT 1'
);
PREPARE nawasena_active_booking_stmt FROM @nawasena_active_booking_ddl;
EXECUTE nawasena_active_booking_stmt;
DEALLOCATE PREPARE nawasena_active_booking_stmt;

-- Do not silently cancel/delete historical pending transactions to force this index.
-- If the unique index cannot be added because legacy duplicates exist, MySQL will fail
-- visibly. Check each order against Midtrans before reconciling duplicate active rows.
SET @nawasena_has_active_booking_index = (
  SELECT COUNT(*) FROM INFORMATION_SCHEMA.STATISTICS
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'payment_transactions'
    AND INDEX_NAME = 'uq_payment_transactions_active_booking'
);
SET @nawasena_active_booking_index_ddl = IF(
  @nawasena_has_active_booking_index = 0,
  'CREATE UNIQUE INDEX uq_payment_transactions_active_booking ON payment_transactions (active_booking_id)',
  'SELECT 1'
);
PREPARE nawasena_active_booking_index_stmt FROM @nawasena_active_booking_index_ddl;
EXECUTE nawasena_active_booking_index_stmt;
DEALLOCATE PREPARE nawasena_active_booking_index_stmt;
