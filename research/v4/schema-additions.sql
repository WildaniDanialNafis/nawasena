-- Research-only additions for Nawasena Stay V4.
-- Apply ONLY to hotel_booking_research_v4, never to the operational hotel_booking DB.
USE hotel_booking_research_v4;

CREATE TABLE IF NOT EXISTS research_v4_room_types (
  type_code VARCHAR(32) NOT NULL,
  display_name VARCHAR(80) NOT NULL,
  base_rate_idr BIGINT UNSIGNED NOT NULL,
  default_capacity TINYINT UNSIGNED NOT NULL,
  PRIMARY KEY (type_code),
  CONSTRAINT chk_research_room_rate_positive CHECK (base_rate_idr > 0),
  CONSTRAINT chk_research_room_capacity_positive CHECK (default_capacity > 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS research_v4_room_profiles (
  room_id BIGINT UNSIGNED NOT NULL,
  type_code VARCHAR(32) NOT NULL,
  room_number VARCHAR(16) NOT NULL,
  floor_number TINYINT UNSIGNED NOT NULL,
  wing ENUM('east','west') NOT NULL,
  view_type ENUM('city','garden','courtyard') NOT NULL,
  PRIMARY KEY (room_id),
  UNIQUE KEY uq_research_room_number (room_number),
  KEY ix_research_room_type (type_code, room_id),
  CONSTRAINT fk_research_room_profile_room FOREIGN KEY (room_id) REFERENCES rooms(id)
    ON UPDATE CASCADE ON DELETE CASCADE,
  CONSTRAINT fk_research_room_profile_type FOREIGN KEY (type_code) REFERENCES research_v4_room_types(type_code)
    ON UPDATE CASCADE ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS research_v4_guest_profiles (
  user_id BIGINT UNSIGNED NOT NULL,
  segment ENUM('leisure','business','family','long_stay') NOT NULL,
  loyalty_tier ENUM('none','silver','gold','platinum') NOT NULL DEFAULT 'none',
  home_city VARCHAR(80) NOT NULL,
  country_code CHAR(2) NOT NULL DEFAULT 'ID',
  profile_created_at DATE NOT NULL,
  PRIMARY KEY (user_id),
  KEY ix_research_guest_segment (segment, loyalty_tier, user_id),
  CONSTRAINT fk_research_guest_user FOREIGN KEY (user_id) REFERENCES users(id)
    ON UPDATE CASCADE ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- Immutable template for baseline bookings. Trial resets restore this snapshot by INSERT ... SELECT.
-- This is intentionally separate from bookings, so request-generated rows can be removed safely.
CREATE TABLE IF NOT EXISTS research_v4_booking_fixtures (
  source_booking_id BIGINT UNSIGNED NOT NULL,
  user_id BIGINT UNSIGNED NOT NULL,
  room_id BIGINT UNSIGNED NOT NULL,
  check_in DATE NOT NULL,
  check_out DATE NOT NULL,
  status ENUM('confirmed','cancelled') NOT NULL,
  created_at DATETIME NOT NULL,
  channel ENUM('direct_web','mobile','ota','corporate','walk_in') NOT NULL,
  adults TINYINT UNSIGNED NOT NULL,
  children TINYINT UNSIGNED NOT NULL,
  lead_time_days SMALLINT UNSIGNED NOT NULL,
  stay_nights TINYINT UNSIGNED NOT NULL,
  rate_per_night_idr BIGINT UNSIGNED NOT NULL,
  total_amount_idr BIGINT UNSIGNED NOT NULL,
  PRIMARY KEY (source_booking_id),
  KEY ix_research_fixture_room_interval (room_id, check_in, check_out, status),
  KEY ix_research_fixture_created (created_at),
  CONSTRAINT chk_research_fixture_interval CHECK (check_out > check_in),
  CONSTRAINT chk_research_fixture_nights CHECK (stay_nights BETWEEN 1 AND 7),
  CONSTRAINT fk_research_fixture_user FOREIGN KEY (user_id) REFERENCES users(id)
    ON UPDATE CASCADE ON DELETE RESTRICT,
  CONSTRAINT fk_research_fixture_room FOREIGN KEY (room_id) REFERENCES rooms(id)
    ON UPDATE CASCADE ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS research_v4_runs (
  run_id VARCHAR(64) NOT NULL,
  protocol_version VARCHAR(16) NOT NULL,
  dataset_id VARCHAR(128) NOT NULL,
  started_at DATETIME(3) NOT NULL,
  finished_at DATETIME(3) NULL,
  run_status ENUM('running','completed','failed','interrupted') NOT NULL DEFAULT 'running',
  configuration JSON NOT NULL,
  environment JSON NOT NULL,
  source_sha256 JSON NOT NULL,
  artifact_sha256 JSON NULL,
  PRIMARY KEY (run_id),
  KEY ix_research_run_started (started_at, run_status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS research_v4_trials (
  trial_id VARCHAR(160) NOT NULL,
  run_id VARCHAR(64) NOT NULL,
  block_id VARCHAR(120) NOT NULL,
  strategy ENUM('s0','s1','s2') NOT NULL,
  workload_pattern ENUM('hotspot','mixed','distributed') NOT NULL,
  concurrency_level SMALLINT UNSIGNED NOT NULL,
  repetition SMALLINT UNSIGNED NOT NULL,
  random_seed BIGINT UNSIGNED NOT NULL,
  started_at DATETIME(3) NOT NULL,
  finished_at DATETIME(3) NOT NULL,
  request_count INT UNSIGNED NOT NULL,
  accepted_count INT UNSIGNED NOT NULL,
  conflict_response_count INT UNSIGNED NOT NULL,
  room_unavailable_response_count INT UNSIGNED NOT NULL,
  other_409_response_count INT UNSIGNED NOT NULL,
  unexpected_response_count INT UNSIGNED NOT NULL,
  overlap_pair_count BIGINT UNSIGNED NOT NULL,
  conflicted_new_booking_count INT UNSIGNED NOT NULL,
  double_booking_rate_percent DECIMAL(7,3) NOT NULL,
  consistency_percent DECIMAL(7,3) NOT NULL,
  mean_latency_ms DECIMAL(12,3) NOT NULL,
  median_latency_ms DECIMAL(12,3) NOT NULL,
  p95_latency_ms DECIMAL(12,3) NOT NULL,
  throughput_requests_per_second DECIMAL(12,3) NOT NULL,
  PRIMARY KEY (trial_id),
  UNIQUE KEY uq_research_trial_block_strategy (block_id, strategy),
  KEY ix_research_trial_analysis (strategy, concurrency_level, workload_pattern, repetition),
  CONSTRAINT fk_research_trial_run FOREIGN KEY (run_id) REFERENCES research_v4_runs(run_id)
    ON UPDATE CASCADE ON DELETE CASCADE,
  CONSTRAINT chk_research_trial_counts CHECK (accepted_count <= request_count),
  CONSTRAINT chk_research_trial_percentages CHECK (double_booking_rate_percent BETWEEN 0 AND 100 AND consistency_percent BETWEEN 0 AND 100)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS research_v4_request_results (
  request_result_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  trial_id VARCHAR(160) NOT NULL,
  request_number SMALLINT UNSIGNED NOT NULL,
  user_id BIGINT UNSIGNED NOT NULL,
  room_id BIGINT UNSIGNED NOT NULL,
  check_in DATE NOT NULL,
  check_out DATE NOT NULL,
  http_status SMALLINT UNSIGNED NOT NULL,
  response_code VARCHAR(80) NULL,
  booking_id BIGINT UNSIGNED NULL,
  latency_ms DECIMAL(12,3) NOT NULL,
  accepted TINYINT(1) NOT NULL,
  PRIMARY KEY (request_result_id),
  UNIQUE KEY uq_research_request_per_trial (trial_id, request_number),
  KEY ix_research_request_response (http_status, response_code),
  KEY ix_research_request_booking (booking_id),
  CONSTRAINT fk_research_request_trial FOREIGN KEY (trial_id) REFERENCES research_v4_trials(trial_id)
    ON UPDATE CASCADE ON DELETE CASCADE,
  CONSTRAINT chk_research_request_interval CHECK (check_out > check_in),
  CONSTRAINT chk_research_request_latency CHECK (latency_ms >= 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
