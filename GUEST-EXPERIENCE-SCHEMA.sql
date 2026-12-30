-- Nawasena Stay guest feedback thread; isolated from the booking experiment tables.
-- Idempotent migration. Does not reset or modify bookings and experiment results.
USE hotel_booking;

CREATE TABLE IF NOT EXISTS guest_feedback (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  booking_id BIGINT UNSIGNED NOT NULL,
  user_id BIGINT UNSIGNED NOT NULL,
  rating TINYINT UNSIGNED NOT NULL,
  category ENUM('service','cleanliness','room','booking','payment','other') NOT NULL DEFAULT 'other',
  message TEXT NOT NULL,
  status ENUM('new','in_review','responded','closed') NOT NULL DEFAULT 'new',
  admin_response TEXT NULL,
  responded_by_admin_id BIGINT UNSIGNED NULL,
  responded_at DATETIME NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_guest_feedback_booking (booking_id),
  KEY ix_guest_feedback_status_created (status, created_at, id),
  KEY ix_guest_feedback_user (user_id, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
