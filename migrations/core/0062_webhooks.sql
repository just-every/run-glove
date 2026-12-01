-- API-007: installation-owned destinations and at-least-once delivery custody.
CREATE TABLE glove_webhook_subscriptions (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  endpoint TEXT NOT NULL,
  origin TEXT NOT NULL,
  event_types TEXT NOT NULL,
  branch_id TEXT,
  signing_secret TEXT,
  created_at TEXT NOT NULL,
  disabled_at TEXT
);

CREATE TABLE glove_webhook_deliveries (
  id INTEGER PRIMARY KEY,
  subscription_id TEXT NOT NULL REFERENCES glove_webhook_subscriptions(id),
  event_id TEXT NOT NULL,
  event_type TEXT NOT NULL,
  body TEXT NOT NULL,
  created_at TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT 'queued',
  due_at TEXT,
  lease_id TEXT,
  attempts INTEGER NOT NULL DEFAULT 0,
  UNIQUE (subscription_id, event_id)
);
CREATE INDEX glove_webhook_due ON glove_webhook_deliveries(due_at) WHERE due_at IS NOT NULL;

CREATE TABLE glove_webhook_attempts (
  delivery_id INTEGER NOT NULL REFERENCES glove_webhook_deliveries(id),
  attempt INTEGER NOT NULL,
  started_at TEXT NOT NULL,
  outcome TEXT NOT NULL,
  http_status INTEGER,
  PRIMARY KEY (delivery_id, attempt)
);
