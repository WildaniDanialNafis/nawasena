// The original HTTP suite mixed hosted D1 with a MySQL-only verifier.
// Its hosted S2 assertions now execute the real route against isolated D1 in CI;
// S0/S1 positive controls and verifier metrics execute against native InnoDB.
import "../integration/d1-booking-mode-isolation.test.mjs";
