-- BOOK-018: the company's website posts signed requests to Glove, and Glove posts
-- signed events to the company's review tool. One row per connected tool. The
-- signing secret is sealed before it is stored; like every other credential it
-- never enters records, exports or the installation archive (excludeTables).
CREATE TABLE glove_tool_links (
  tool TEXT PRIMARY KEY CHECK(tool IN ('website','reviews')),
  connection TEXT NOT NULL,
  address TEXT,
  secret TEXT NOT NULL,
  since TEXT NOT NULL,
  connected_at TEXT NOT NULL,
  set_by TEXT NOT NULL
);
