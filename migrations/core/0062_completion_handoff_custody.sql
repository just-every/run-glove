-- Use the native anonymized job as the fence for late MCP writes. These
-- triggers keep Base's audit and policy receipts while withdrawing job links.
CREATE VIEW glove_erased_handoff_links AS
SELECT id
FROM glove_records
WHERE kind='jobs' AND json_extract(data,'$.erasedAt') IS NOT NULL;

CREATE TRIGGER glove_handoff_audit_insert AFTER INSERT ON agent_door_audit
WHEN NEW.row ->> '$.resource' GLOB 'glove://unbilled-jobs/*'
  AND EXISTS (SELECT 1 FROM glove_erased_handoff_links WHERE id=substr(NEW.row ->> '$.resource',length('glove://unbilled-jobs/')+1))
BEGIN
  UPDATE agent_door_audit SET row=json_set(row,'$.resource',NULL) WHERE id=NEW.id;
END;

CREATE TRIGGER glove_handoff_audit_update AFTER UPDATE OF row ON agent_door_audit
WHEN NEW.row ->> '$.resource' GLOB 'glove://unbilled-jobs/*'
  AND EXISTS (SELECT 1 FROM glove_erased_handoff_links WHERE id=substr(NEW.row ->> '$.resource',length('glove://unbilled-jobs/')+1))
BEGIN
  UPDATE agent_door_audit SET row=json_set(row,'$.resource',NULL) WHERE id=NEW.id;
END;

CREATE TRIGGER glove_handoff_review_insert AFTER INSERT ON agent_door_reviews
WHEN NEW.saved ->> '$.summary.uri' GLOB 'glove://unbilled-jobs/*'
  AND EXISTS (SELECT 1 FROM glove_erased_handoff_links WHERE id=substr(NEW.saved ->> '$.summary.uri',length('glove://unbilled-jobs/')+1))
BEGIN
  UPDATE agent_door_reviews SET saved=json_remove(saved,'$.summary.uri') WHERE id=NEW.id;
END;

-- The shared approval runner re-reads authorized data on every approved read
-- replay. Retain the receipt and other event types without saving job payloads.
CREATE TRIGGER glove_handoff_approval_resource_result AFTER UPDATE OF result ON agent_door_approvals
WHEN (NEW.saved ->> '$.tool' = 'resources/read' AND NEW.saved ->> '$.args.uri' GLOB 'glove://unbilled-jobs/*' AND NEW.result -> '$.result' IS NOT NULL)
BEGIN
  UPDATE agent_door_approvals SET result=json_remove(NEW.result,'$.result') WHERE id=NEW.id;
END;

CREATE TRIGGER glove_handoff_approval_poll_result AFTER UPDATE OF result ON agent_door_approvals
WHEN NEW.saved ->> '$.tool' = 'glove.events.list' AND EXISTS (
  SELECT 1 FROM json_each(NEW.result,'$.result.events') WHERE value ->> '$.type' = 'job.completed'
)
BEGIN
  UPDATE agent_door_approvals SET result=json_set(NEW.result,'$.result.events',json((
    SELECT json_group_array(json(value)) FROM json_each(NEW.result,'$.result.events')
    WHERE value ->> '$.type' IS NOT 'job.completed'
  ))) WHERE id=NEW.id;
END;

-- A read can pass authorization just before erasure commits and try to retain
-- its pending approval afterward. Retire it through the same path as old ones.
CREATE TRIGGER glove_handoff_approval_insert AFTER INSERT ON agent_door_approvals
WHEN NEW.saved ->> '$.args.uri' GLOB 'glove://unbilled-jobs/*'
  AND EXISTS (SELECT 1 FROM glove_erased_handoff_links WHERE id=substr(NEW.saved ->> '$.args.uri',length('glove://unbilled-jobs/')+1))
BEGIN
  UPDATE agent_door_approvals SET saved=saved WHERE id=NEW.id;
END;

CREATE TRIGGER glove_handoff_approval_withdraw AFTER UPDATE OF saved ON agent_door_approvals
WHEN NEW.saved ->> '$.args.uri' GLOB 'glove://unbilled-jobs/*'
  AND EXISTS (SELECT 1 FROM glove_erased_handoff_links WHERE id=substr(NEW.saved ->> '$.args.uri',length('glove://unbilled-jobs/')+1))
BEGIN
  UPDATE agent_door_approvals SET
    saved=json_set(json_remove(NEW.saved,'$.args.uri','$.summary.uri'),'$.tombstone',json('true')),
    state='refused', approvals='[]', result='{"outcome":"refused","code":"subject_erased","decision":null}'
  WHERE id=NEW.id;
END;

CREATE TRIGGER glove_handoff_job_erased AFTER UPDATE OF data ON glove_records
WHEN NEW.kind='jobs' AND NEW.data ->> '$.erasedAt' IS NOT NULL AND OLD.data ->> '$.erasedAt' IS NULL
BEGIN
  UPDATE agent_door_audit SET row=json_set(row,'$.resource',NULL)
    WHERE row ->> '$.resource' = 'glove://unbilled-jobs/' || NEW.id;
  UPDATE agent_door_reviews SET saved=json_remove(saved,'$.summary.uri')
    WHERE saved ->> '$.summary.uri' = 'glove://unbilled-jobs/' || NEW.id;
  UPDATE agent_door_approvals SET saved=saved
    WHERE saved ->> '$.args.uri' = 'glove://unbilled-jobs/' || NEW.id;
END;
