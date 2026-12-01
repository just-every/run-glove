-- Contact and issuer changes permanently withdraw links that were already shared.
DROP TRIGGER glove_customer_hub_withdraw;

CREATE TRIGGER glove_customer_hub_withdraw AFTER UPDATE OF data ON glove_records
WHEN NEW.kind='customers' AND (
  json_extract(NEW.data,'$.erasedAt') IS NOT NULL OR
  json_extract(NEW.data,'$.mergedInto') IS NOT NULL OR
  json_extract(NEW.data,'$.archived')=1 OR
  EXISTS (
    SELECT 1 FROM json_each('["email","phone","contact","billingContact","apEmail","contacts"]') AS field
    WHERE json_extract(OLD.data,'$.' || field.value) IS NOT json_extract(NEW.data,'$.' || field.value)
  )
)
BEGIN
  DELETE FROM glove_customer_hub_secrets WHERE customer_id=NEW.id;
END;

CREATE INDEX glove_customer_hub_issuer ON glove_customer_hub_secrets(issuer_id);

CREATE TRIGGER glove_customer_hub_issuer_inactive AFTER UPDATE OF status ON oa_operators
WHEN NEW.status <> 'active'
BEGIN
  DELETE FROM glove_customer_hub_secrets WHERE issuer_id=NEW.id;
END;

CREATE TRIGGER glove_customer_hub_issuer_deleted AFTER DELETE ON oa_operators
BEGIN
  DELETE FROM glove_customer_hub_secrets WHERE issuer_id=OLD.id;
END;
