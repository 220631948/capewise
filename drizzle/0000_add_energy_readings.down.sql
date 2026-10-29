-- Reverses 0000_add_energy_readings.sql: drops the only object that migration creates.
-- The FK constraint is dropped with the table.
DROP TABLE "energy_readings";
