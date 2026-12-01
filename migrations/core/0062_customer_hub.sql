-- One reusable bearer per customer. Only its hash is kept, outside the backup.
CREATE TABLE glove_customer_hub_secrets (
  customer_id TEXT PRIMARY KEY,
  id TEXT NOT NULL UNIQUE,
  hash TEXT NOT NULL UNIQUE,
  issuer_id TEXT NOT NULL,
  expires_at TEXT NOT NULL
);

CREATE TRIGGER glove_customer_hub_delete AFTER DELETE ON glove_records
WHEN OLD.kind='customers'
BEGIN
  DELETE FROM glove_customer_hub_secrets WHERE customer_id=OLD.id;
END;

CREATE TRIGGER glove_customer_hub_withdraw AFTER UPDATE OF data ON glove_records
WHEN NEW.kind='customers' AND (
  json_extract(NEW.data,'$.erasedAt') IS NOT NULL OR
  json_extract(NEW.data,'$.mergedInto') IS NOT NULL OR
  json_extract(NEW.data,'$.archived')=1 OR
  json_extract(OLD.data,'$.email') IS NOT json_extract(NEW.data,'$.email')
)
BEGIN
  DELETE FROM glove_customer_hub_secrets WHERE customer_id=NEW.id;
END;
