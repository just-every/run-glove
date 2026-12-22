-- COMM-029: what Glove sends to the company's review tool, one row per event. The
-- exact body is kept until the receiver takes it, so every attempt is identical.
-- `copy` says whether the receiver holds it: 'possible' once an attempt left
-- without a clear refusal, 'held' once it was accepted.
CREATE TABLE glove_tool_deliveries (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  event_id TEXT NOT NULL UNIQUE,
  connection TEXT NOT NULL,
  receiver TEXT NOT NULL,
  type TEXT NOT NULL CHECK(type IN ('job.finished','customer.changed')),
  unit TEXT,
  job_id TEXT,
  customer_id TEXT NOT NULL,
  open_problem INTEGER NOT NULL,
  do_not_contact INTEGER NOT NULL,
  undone INTEGER NOT NULL DEFAULT 0,
  occurred_at TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT 'waiting' CHECK(state IN ('waiting','retrying','delivered','failed')),
  attempts INTEGER NOT NULL DEFAULT 0,
  next_at INTEGER NOT NULL DEFAULT 0,
  sending_until INTEGER,
  body TEXT,
  cause TEXT,
  http_status INTEGER,
  attempted_at INTEGER,
  delivered_at INTEGER,
  copy TEXT NOT NULL DEFAULT 'none' CHECK(copy IN ('none','possible','held'))
);
CREATE UNIQUE INDEX glove_tool_finished ON glove_tool_deliveries(connection,unit,occurred_at) WHERE type='job.finished';
CREATE INDEX glove_tool_due ON glove_tool_deliveries(connection,state,next_at);
CREATE INDEX glove_tool_customer ON glove_tool_deliveries(customer_id);
