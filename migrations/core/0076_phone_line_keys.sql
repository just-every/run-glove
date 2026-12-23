-- COMM-009: the phone provider's key for the number the firm's calls come in on.
-- Like every other credential it lives outside glove_records, so state, the
-- business export and the installation archive (excludeTables) never carry it.
-- Only adds one table: an installation that takes no calls keeps it empty.
CREATE TABLE IF NOT EXISTS glove_phone_line_keys (
  id INTEGER PRIMARY KEY CHECK(id=1),
  value TEXT NOT NULL,
  set_by TEXT NOT NULL,
  set_at TEXT NOT NULL
);
