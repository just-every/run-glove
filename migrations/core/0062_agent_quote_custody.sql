-- Customer erasure removes requests in the same transaction that tombstones
-- existing agent decisions. Abort any late admission that already resolved
-- a removed request, so it cannot claim a key or retain approval arguments.
CREATE TRIGGER glove_agent_quote_live_request BEFORE INSERT ON agent_door_audit
WHEN json_extract(NEW.row,'$.tool')='glove.quotes.prepare'
 AND json_extract(NEW.row,'$.resource.kind')='enquiry'
 AND json_extract(NEW.row,'$.tombstone') IS NULL
 AND NOT EXISTS (
   SELECT 1 FROM glove_records request JOIN glove_records customer
     ON customer.kind='customers' AND customer.id=json_extract(request.data,'$.customerId')
   WHERE request.kind='enquiries' AND request.id=json_extract(NEW.row,'$.resource.id')
     AND json_extract(customer.data,'$.erasedAt') IS NULL
 )
BEGIN
  SELECT RAISE(ABORT,'agent_quote_request_unavailable');
END;
