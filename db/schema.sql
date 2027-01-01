-- Hotel-booking research prototype; MySQL 8+ / InnoDB.
-- Intentional: there is NO unique/exclusion constraint for booking intervals.
-- s0/s1 must be able to create overlaps so their behavior can be compared with s2.
CREATE DATABASE IF NOT EXISTS hotel_booking
  CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;
USE hotel_booking;

CREATE TABLE IF NOT EXISTS users (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  name VARCHAR(120) NOT NULL,
  email VARCHAR(190) NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_users_email (email)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS rooms (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  name VARCHAR(120) NOT NULL,
  type VARCHAR(40) NOT NULL,
  capacity TINYINT UNSIGNED NOT NULL DEFAULT 2,
  status VARCHAR(20) NOT NULL DEFAULT 'available',
  PRIMARY KEY (id),
  KEY ix_rooms_status (status)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS bookings (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id BIGINT UNSIGNED NOT NULL,
  room_id BIGINT UNSIGNED NOT NULL,
  check_in DATE NOT NULL,
  check_out DATE NOT NULL,
  status ENUM('confirmed', 'cancelled') NOT NULL DEFAULT 'confirmed',
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY ix_bookings_room_interval (room_id, check_in, check_out),
  KEY ix_bookings_status (status),
  CONSTRAINT fk_bookings_user FOREIGN KEY (user_id) REFERENCES users (id)
    ON UPDATE CASCADE ON DELETE RESTRICT,
  CONSTRAINT fk_bookings_room FOREIGN KEY (room_id) REFERENCES rooms (id)
    ON UPDATE CASCADE ON DELETE RESTRICT,
  CONSTRAINT chk_bookings_interval CHECK (check_out > check_in)
) ENGINE=InnoDB;

-- Check MySQL's default isolation level with:
-- SELECT @@transaction_isolation; -- expected: REPEATABLE-READ
